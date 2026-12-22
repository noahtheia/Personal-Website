// runEvaluation tests for evaluate.ts, split from evaluate.test.ts to keep
// each test file under about 2 s. Synthetic data only: every outcome here is a
// seeded random series or a planted signal, never a real return.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import { EQ_DUR_INDEX, N_TARGETS, TARGET_INDEX } from "./engine-types.ts";
import type { CalibrationFile, OutcomeSet, Precomputed } from "./engine-types.ts";
import { calibrationGate, capGrade, descriptiveScores, evaluateOutcomes, runEvaluation, workspace } from "./evaluate.ts";
import { calibrationWithRates, finiteDeep, macroFixture, makeFixture, pricingFixture, returnsBook, validCalibration, type Fixture } from "./evaluate.fixture.ts";
import { PRICING_IDS, TARGET_IDS } from "./ids.ts";
import type { PricingId } from "./types.ts";

const EV = CONFIG.evaluation;

/**
 * A planted fixture (ρ = 0.3 on rung 1 for every target), long enough that
 * runEvaluation's forward-only main family (amendment A8: L − 119 draws, 420
 * here) can reach Holm × K_spec ≤ 0.05, which needs at least 400 draws.
 */
const PLANT_D = "2017-12";
const PLANT = makeFixture({ D: PLANT_D, seed: 11, rho: 0.3 });
/** The observed run with rung 1 operative, as runEvaluation's main family computes it. */
const PLANT_OBSERVED = evaluateOutcomes(workspace(PLANT.pre), PLANT.y, [1]);

test("runEvaluation, no-edge path: every output finite, scores descriptive, decades omitted, draws listed", () => {
  // predictors point the wrong way and 216 draws cannot pass Holm: no ladder rung passes
  const full = makeFixture({ D: "1990-12", seed: 31, rho: 0.3, sign: -1 });
  // shorter family windows keep the test fast (main: L − 119 forward draws; macro and pricing: 2(L − 119))
  const w = full.pre.windows;
  const cut = (r: readonly [number, number], L: number): [number, number] => [r[0], Math.min(r[1], r[0] + L - 1)];
  const pricingW = Object.fromEntries(PRICING_IDS.map((id) => [id, cut(w.pricing[id], 121)])) as Record<PricingId, [number, number]>;
  const fx: Fixture = { ...full, pre: { ...full.pre, windows: { ...w, main: cut(w.main, 180), macro: cut(w.macro, 121), pricing: pricingW } } };
  const variant = (v: Precomputed["variant"]): Precomputed => ({ ...fx.pre, variant: v });
  const calib: CalibrationFile = validCalibration();
  const stages = new Set<string>();
  const res = runEvaluation({
    base: fx.pre,
    revised: variant("revised"),
    splice: variant("splice"),
    yBase: fx.y,
    ySplice: fx.y,
    macro: macroFixture(fx),
    pricing: pricingFixture(fx),
    returns: returnsBook(fx.cal, 0.006),
    derived: fx.derived,
    log: null,
    previousNow: null,
    calibration: calib,
    staleTargets: TARGET_IDS.map(() => false),
    unusualAtD: false,
    onProgress: (stage) => stages.add(stage),
  });
  assert.deepEqual(res.calibration, { ok: true, reason: null, oversize: { rungs: [], targets: [] } });
  assert.equal(res.systemGate, false);
  assert.deepEqual(res.operative, []);
  assert.equal(res.scoreKind, "descriptive");
  assert.equal(res.scores.length, N_TARGETS);
  const D = fx.cal.n - 1;
  for (let a = 0; a < N_TARGETS; a++) assert.ok(Number.isFinite(res.scores[a][D]), TARGET_IDS[a]);
  assert.deepEqual(res.scores, descriptiveScores(fx.pre));
  for (const t of res.targets) {
    assert.equal(t.grade, "none");
    assert.equal(t.isCall, false);
    assert.equal(t.isWatch, false);
    assert.equal(t.ctR2, 0);
    assert.equal(t.cwT, 0);
    assert.equal(t.h1.icU, 0);
    assert.equal(t.placeboHist.length, CONFIG.output.placeboHistBins);
    assert.ok(t.placeboRange[0] < t.placeboRange[1]);
    finiteDeep({ ...t, live: null }, t.id);
  }
  // no operative rung: every score is 0, so no spell and every episode check fails (record.targets[].episodes)
  for (const t of res.targets) assert.deepEqual(t.episodes, { spells: 0, hits: 0, hitRate: null, loeoPass: false, lodoPass: false, pass: false }, t.id);
  const hy = res.targets[TARGET_INDEX.HY];
  assert.deepEqual(hy.decades, []);
  assert.deepEqual(hy.spells, []);
  assert.deepEqual(
    res.targets[TARGET_INDEX.AU].decades.map((d) => d.decade),
    ["1980s", "1990s"],
  );
  assert.deepEqual(
    res.targets[TARGET_INDEX.EQ].decades.map((d) => d.decade),
    ["1970s", "1980s", "1990s"],
  );
  assert.ok(res.ladder.every((r) => !r.pass));
  finiteDeep(res.ladder, "ladder");
  finiteDeep(res.chance, "chance");
  finiteDeep(res.macro, "macro");
  finiteDeep(res.pricing, "pricing");
  finiteDeep(res.oldRule, "oldRule");
  assert.equal(res.oldRule.nominal, EV.oldRule.nominal);
  assert.ok(res.oldRule.placebo >= 0 && res.oldRule.placebo <= 1);
  assert.equal(res.power.length, (4 + N_TARGETS) * EV.power.rhos.length);
  for (const p of res.power) assert.ok(p.power >= 0 && p.power <= 1, p.test);
  assert.equal(Object.keys(res.mde).length, 4 + N_TARGETS);
  assert.ok(res.status.every((row) => row.every((s) => s === "")));
  assert.equal(res.noCallShare, 1);
  assert.equal(res.chance.tests, EV.totalTests);
  assert.equal(res.chance.calls, 0);
  assert.equal(res.chance.watch, 0);
  assert.equal(res.chance.watchOnMain, false);
  const L = fx.pre.windows.main[1] - fx.pre.windows.main[0] + 1;
  assert.deepEqual(res.draws[0], { window: ["1972-01", fx.cal.months[fx.pre.windows.main[1]]], n: L - 119, family: "main" }, "main: forward only (A8)");
  assert.equal(res.draws[1].n, 2 * (121 - 119), "macro: both directions");
  assert.equal(res.draws.length, 2 + PRICING_IDS.length);
  // each entry names its family, so the page never has to infer it from the position
  assert.deepEqual(res.draws.map((d) => d.family), ["main", "macro", ...PRICING_IDS.map((id) => `pricing:${id}`)]);
  for (const d of res.draws) assert.ok(d.n > 0);
  for (const d of res.draws.slice(1)) assert.equal(d.n % 2, 0, `${d.family}: both directions, an even count`);
  assert.equal(res.systemDemoted, false);
  assert.deepEqual(res.demotions, []);
  for (const s of ["main", "splice", "macro", "pricing", "power", "oldRule"]) assert.ok(stages.has(s), s);
  // observed is an owned copy
  assert.deepEqual(res.observed.operative, []);
});

function plantedEvaluation(calibration: CalibrationFile | null, ySplice: OutcomeSet) {
  // short macro and pricing windows keep the test fast (their families are tested above and in their own modules)
  const w = PLANT.pre.windows;
  const short = (r: readonly [number, number]): [number, number] => [r[0], r[0] + 2 * EV.placebo.minOffset];
  const pricing = Object.fromEntries(PRICING_IDS.map((id) => [id, short(w.pricing[id])])) as Record<PricingId, [number, number]>;
  const base: Precomputed = { ...PLANT.pre, windows: { ...w, macro: short(w.macro), pricing } };
  return runEvaluation({
    base,
    revised: { ...base, variant: "revised" },
    splice: { ...base, variant: "splice" },
    yBase: PLANT.y,
    ySplice,
    macro: macroFixture({ ...PLANT, pre: base }),
    pricing: pricingFixture({ ...PLANT, pre: base }),
    returns: returnsBook(PLANT.cal, 0.006),
    derived: PLANT.derived,
    log: null,
    previousNow: null,
    calibration,
    staleTargets: TARGET_IDS.map(() => false),
    unusualAtD: false,
  });
}

const VALID_CALIBRATION: CalibrationFile = validCalibration();

let PLAIN: ReturnType<typeof plantedEvaluation> | null = null;
/** The planted run with the plain accepted calibration (shared by the A9 tests). */
function plainPlanted(): ReturnType<typeof plantedEvaluation> {
  PLAIN ??= plantedEvaluation(VALID_CALIBRATION, PLANT.y);
  return PLAIN;
}

test("runEvaluation, planted signal: one set of call / Watch flags drives the records, the counts and history.status at D", () => {
  const res = plainPlanted();
  const D = PLANT.cal.n - 1;
  assert.deepEqual(res.calibration, { ok: true, reason: null, oversize: { rungs: [], targets: [] } });
  assert.equal(res.systemGate, true);
  assert.deepEqual(res.operative, [1]);
  assert.equal(res.scoreKind, "call-strength");
  assert.equal(res.scores, res.observed.s);
  assert.deepEqual(res.observed.f1, PLANT_OBSERVED.run.f1);
  assert.ok(res.targets.some((t) => t.grade !== "none"), "the planted signal grades something");
  for (const t of res.targets) {
    const a = TARGET_INDEX[t.id];
    // no demotion, no splice or revision flag (identical variants): the final grade is the capped one
    assert.equal(t.spliceSensitive, false);
    assert.equal(t.realtimeVsRevised.flag, false);
    assert.equal(t.grade, capGrade(t.gradeUncapped, t.flags));
    assert.equal(res.status[a][D], t.isCall ? "C" : t.isWatch ? "W" : "");
    if (t.isCall) assert.ok(t.grade === "moderate" || t.grade === "strong");
    if (t.isWatch) assert.ok(!t.isCall && t.grade !== "none" && Math.abs(res.scores[a][D]) >= EV.grades.watch.absSMin);
    assert.equal(t.h1.icU, PLANT_OBSERVED.targets[a].icU1);
    finiteDeep({ ...t, live: null, episodes: null }, t.id);
    // episodes: the grading's own statistics (gates "spells", "hitRate", "loeo", "lodo"), published whatever the grade
    const ep = t.episodes!;
    const obs = PLANT_OBSERVED.targets[a];
    assert.deepEqual([ep.spells, ep.hits, ep.loeoPass, ep.lodoPass], [obs.spellsTodaySign, obs.hits, obs.loeo, obs.lodo]);
    assert.equal(ep.hitRate, ep.spells > 0 ? ep.hits / ep.spells : null);
    assert.ok(ep.hits <= ep.spells);
    const gate = (id: string) => t.gates.find((g) => g.gate === id);
    if (gate("spells")) assert.equal(gate("spells")!.value, ep.spells);
    assert.equal(ep.pass, ep.spells >= EV.episodes.minSpells && (ep.hitRate ?? 0) >= EV.episodes.minHitRate && (!EV.episodes.loeo || ep.loeoPass) && ep.lodoPass);
  }
  const eq = res.targets[TARGET_INDEX.EQ];
  const dur = res.targets[TARGET_INDEX.DUR];
  if (eq.isCall || dur.isCall) assert.ok(!res.targets[EQ_DUR_INDEX].isCall && !res.targets[EQ_DUR_INDEX].isWatch);
  assert.equal(res.chance.calls, res.targets.filter((t) => t.isCall).length);
  assert.equal(res.chance.watch, res.targets.filter((t) => t.isWatch).length);
  assert.ok(res.noCallShare >= 0 && res.noCallShare <= 1);
  // history before D follows the recomputed path of graded targets only
  for (const t of res.targets) if (t.grade === "none") assert.ok(res.status[TARGET_INDEX[t.id]].slice(0, D).every((x) => x === ""));
  finiteDeep(res.chance, "chance");
  for (const p of res.power) assert.ok(p.power >= 0 && p.power <= 1);
  // rung 1 carries ρ = 0.3 on every target: power at the largest ρ is high
  const top = EV.power.rhos[EV.power.rhos.length - 1];
  assert.ok((res.power.find((p) => p.test === "ladder:r1" && p.rho === top)?.power ?? 0) > 0.5);
});

test("runEvaluation, calibration missing: the gate passes but every grade is none; splice flags only where a target splice exists", () => {
  const noise = makeFixture({ D: PLANT_D, seed: 99, rho: 0 });
  const res = plantedEvaluation(null, noise.y);
  assert.deepEqual(res.calibration, { ok: false, reason: EV.calibration.onMissingOrFailed.reason, oversize: { rungs: [], targets: [] } });
  assert.equal(res.systemGate, true);
  assert.deepEqual(res.operative, [1]);
  assert.equal(res.scoreKind, "call-strength");
  const graded = res.targets.filter((t) => t.gradeUncapped !== "none");
  assert.ok(graded.length > 0, "the planted signal grades something before the calibration gate");
  for (const t of res.targets) {
    assert.equal(t.grade, "none", t.id);
    assert.equal(t.isCall, false);
    assert.equal(t.isWatch, false);
    assert.equal(t.realtimeVsRevised.flag, false);
    assert.equal(t.realtimeVsRevised.rt, t.realtimeVsRevised.rev);
    finiteDeep({ ...t, live: null, episodes: null }, t.id);
    assert.ok(t.episodes, "episodes are computed under a closed calibration gate too");
    // the splice variant (noise outcomes) grades nothing: a flag wherever the base grade differs, but only for targets with a target splice
    const spliced = !["DUR", "HY", "USD"].includes(t.id);
    assert.equal(t.spliceSensitive, spliced && t.gradeUncapped !== "none", t.id);
  }
  assert.ok(res.status.every((row) => row.every((x) => x === "")));
  assert.equal(res.chance.calls, 0);
  assert.equal(res.chance.watch, 0);
  assert.equal(res.ladder[0].pass, true);
});

const GRADES_ASC = ["none", "watch", "moderate", "strong"] as const;

test("runEvaluation, A9: an oversize target is capped at Watch with its flag and lends the others nothing; no other grade rises", () => {
  const plain = plainPlanted();
  // premise: the planted run makes at least one Moderate (or better) target
  const strong = plain.targets.filter((t) => t.grade === "moderate" || t.grade === "strong").map((t) => t.id);
  assert.ok(strong.length > 0, "the planted signal grades something Moderate or better");
  const capIds = new Set(strong);
  const rates = Object.fromEntries(strong.map((id) => [`h1:${id}`, EV.calibration.maxRejection + 0.006]));
  const res = plantedEvaluation(calibrationWithRates(rates), PLANT.y);
  assert.equal(res.calibration.ok, true, "an oversize target does not fail the file");
  assert.deepEqual(
    res.calibration.oversize.targets.map((t) => t.target),
    TARGET_IDS.filter((id) => capIds.has(id)),
  );
  assert.deepEqual(res.calibration.oversize.rungs, []);
  assert.equal(res.systemGate, true);
  assert.deepEqual(res.operative, plain.operative);
  for (const t of res.targets) {
    const before = plain.targets[TARGET_INDEX[t.id]];
    if (capIds.has(t.id)) {
      // its own tests are those of the unmasked family: what it would have scored
      assert.deepEqual(t.h1, before.h1, `${t.id}: its own tests are unchanged`);
      assert.equal(t.gradeUncapped, before.gradeUncapped, `${t.id}: the uncapped grade is the run's own`);
      assert.equal(t.flags.calibrationOversize, true, t.id);
      assert.equal(t.grade, "watch", `${t.id}: capped at Watch`);
      assert.equal(t.isCall, false, t.id);
      assert.equal(t.grade, capGrade(t.gradeUncapped, t.flags));
    } else {
      // A9-STAT-1: the others see an oversize target as p = 1, so their q and WY p can only rise; raw p is untouched
      const { q, pWY, ...raw } = t.h1;
      const { q: q0, pWY: pWY0, ...raw0 } = before.h1;
      assert.deepEqual(raw, raw0, `${t.id}: raw p, percentile and pPen are unchanged`);
      assert.ok(q >= q0 - 1e-15, `${t.id}: q cannot fall (${q} vs ${q0})`);
      if (Number.isFinite(pWY0)) assert.ok(pWY >= pWY0 - 1e-15, `${t.id}: WY p cannot fall`);
      assert.equal(t.flags.calibrationOversize, false, t.id);
      assert.ok(GRADES_ASC.indexOf(t.grade) <= GRADES_ASC.indexOf(before.grade), `${t.id}: the grade cannot rise (${t.grade} vs ${before.grade})`);
    }
  }
  assert.equal(res.chance.calls, res.targets.filter((t) => t.isCall).length);
  assert.equal(res.chance.watch, res.targets.filter((t) => t.isWatch).length);
  // the chance meter's draws apply the same cap: their expected calls cannot rise
  assert.ok(res.chance.callsExpected[0] <= plain.chance.callsExpected[0]);
  assert.equal(res.chance.gateOpenRate, plain.chance.gateOpenRate, "an oversize target does not touch the draws' re-selection");
});

test("runEvaluation, A9: an oversize rung cannot open the gate; a system gate above maxRejection fails the file (no-edge)", () => {
  const plain = plainPlanted();
  assert.deepEqual(plain.operative, [1]);
  // rung 1 (the planted signal) oversize: the file is accepted, but rung 1 cannot pass, so the gate stays closed
  const res = plantedEvaluation(calibrationWithRates({ "ladder:r1": 0.081 }), PLANT.y);
  assert.equal(res.calibration.ok, true);
  assert.deepEqual(res.calibration.oversize, { rungs: [{ rung: 1, rejection5: 0.081 }], targets: [] });
  assert.equal(res.systemGate, false);
  assert.deepEqual(res.operative, []);
  assert.equal(res.scoreKind, "descriptive");
  assert.equal(res.ladder[0].oversize, true);
  assert.equal(res.ladder[0].pass, false);
  assert.deepEqual(
    res.ladder.map((l) => l.p),
    plain.ladder.map((l) => l.p),
    "the ladder's p values are unchanged",
  );
  assert.ok(res.targets.every((t) => t.grade === "none" && !t.isCall && !t.isWatch));
  assert.ok(res.chance.gateOpenRate <= plain.chance.gateOpenRate, "no draw's re-selection can use rung 1 either");
  assert.deepEqual([res.chance.callsExpected, res.chance.watchExpected], [[0, 0, 0], [0, 0, 0]]);
  // the system gate above maxRejection is a system-level failure: the file fails and nothing is graded. runEvaluation reads
  // the file only through calibrationGate, so such a file (even with an oversize rung) runs exactly as the missing file of
  // the "calibration missing" test above: verdict no-edge, every grade none, no oversize consequence.
  const sys = { ...calibrationWithRates({ "ladder:r1": 0.081 }), familyWise: [{ family: "system-gate", rejection5: EV.calibration.maxRejection + 0.01, calibrated: true }] };
  assert.deepEqual(calibrationGate(sys), calibrationGate(null));
  assert.deepEqual(calibrationGate(sys), { ok: false, reason: EV.calibration.onMissingOrFailed.reason, oversize: { rungs: [], targets: [] } });
});
