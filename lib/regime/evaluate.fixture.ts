// Synthetic fixtures shared by evaluate.test.ts and evaluate-run.test.ts (test
// support only; no engine module imports this file). Every outcome is a seeded
// random series or a planted signal, never a real return.
import assert from "node:assert/strict";
import { CONFIG, CONFIG_SHA256 } from "./config.ts";
import { EQ_DUR_INDEX, N_PRIMITIVE, N_TARGETS, TARGET_INDEX, calIndex, engineCalendar, nanVec } from "./engine-types.ts";
import type { AnalogWeights, CalibrationFile, Calendar, MacroPrepared, MacroResult, Memberships, OutcomeSet, Precomputed, PricingPrepared, PricingResult, ReturnsBook, ScoreBook, TargetDerived, TargetEvaluation, Vec } from "./engine-types.ts";
import { CALIBRATION_METHOD, GATED_TESTS, precompute, SYSTEM_GATE_TEST } from "./evaluate.ts";
import { MACRO_OUTCOME_IDS, NAME_IDS, PRICING_IDS, TARGET_IDS } from "./ids.ts";
import { runMacro } from "./macro.ts";
import { runPricing } from "./pricing.ts";
import type { MacroOutcomeId, Month, PricingId, TargetId } from "./types.ts";

export const WF = Math.max(0, calIndex(engineCalendar("2000-01"), CONFIG.evaluation.windows.walkForwardFrom));

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(r: () => number): number {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

export function ar1(n: number, r: () => number, phi: number): Float64Array {
  const x = new Float64Array(n);
  let v = gauss(r);
  const c = Math.sqrt(1 - phi * phi);
  for (let t = 0; t < n; t++) {
    v = phi * v + c * gauss(r);
    x[t] = v;
  }
  return x;
}

export const SIGMA = 0.04;
export const M = 0.005;

export type Fixture = { cal: Calendar; pre: Precomputed; y: OutcomeSet; derived: TargetDerived; z: Float64Array[] };

/**
 * y1_a(t) = ρ z_a(t) + √(1 − ρ²) ε (ε iid) with z_a an AR(1) state predictor;
 * rung 1's ĉ is sign·z_a, rungs 2 and 3 are independent AR(1) series (pure
 * noise). EQ_DUR = (y_EQ − y_DUR)/√2 (equal σ). Weights: no rows (rung 4 is
 * NaN) unless kernel is set (rows from 1970-01).
 */
export function makeFixture(o: { D: Month; seed: number; rho?: number; sign?: 1 | -1; phi?: number; kernel?: boolean }): Fixture {
  const cal = engineCalendar(o.D);
  const n = cal.n;
  const r = rng(o.seed);
  const rho = o.rho ?? 0;
  const sign = o.sign ?? 1;
  const phi = o.phi ?? 0.9;
  const z: Float64Array[] = [];
  const y1: Vec[] = [];
  const y12: Vec[] = [];
  const noise1: Float64Array[] = [];
  const noise2: Float64Array[] = [];
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const za = ar1(n, r, phi);
    z.push(za);
    noise1.push(ar1(n, r, phi));
    noise2.push(ar1(n, r, phi));
    const ya = nanVec(n);
    for (let t = 0; t < n - 1; t++) ya[t] = rho * za[t] + Math.sqrt(1 - rho * rho) * gauss(r);
    y1.push(ya);
  }
  const ed = nanVec(n);
  for (let t = 0; t < n - 1; t++) ed[t] = (y1[TARGET_INDEX.EQ][t] - y1[TARGET_INDEX.DUR][t]) / Math.SQRT2;
  y1.push(ed);
  for (let a = 0; a < N_TARGETS; a++) {
    const v = nanVec(n);
    for (let t = 0; t + 12 <= n - 1; t++) {
      let s = 0;
      for (let k = 0; k < 12; k++) s += y1[a][t + k];
      v[t] = s / Math.sqrt(12);
    }
    y12.push(v);
  }
  const zeros = () => new Float64Array(n);
  const ones = () => new Float64Array(n).fill(1);
  const cHat = [z.map((v) => v.map((x) => sign * x)), noise1, noise2];
  const cOp: Vec[][] = [];
  for (let mask = 0; mask < 8; mask++) {
    const bits = [0, 1, 2].filter((b) => mask & (1 << b));
    cOp.push(
      Array.from({ length: N_PRIMITIVE }, (_, a) => {
        const v = zeros();
        for (const b of bits) for (let t = 0; t < n; t++) v[t] += cHat[b][a][t] / Math.sqrt(bits.length);
        return v;
      }),
    );
  }
  const scores: ScoreBook = {
    c: cHat,
    rmsC: cHat.map((k) => k.map(ones)),
    cHat,
    n: cHat.map((k) => k.map(() => 1)),
    xPerp: [noise1, noise2],
    gamma: [noise1.map(zeros), noise2.map(zeros)],
    cOp,
    rmsOp: cOp.map((k) => k.map(ones)),
    nOp: cOp.map((k) => k.map(() => 1)),
    inputs: z.map(() => [zeros(), zeros(), zeros(), zeros(), zeros()]),
  };
  const weights: AnalogWeights = {
    p0: WF,
    embargo: 12,
    rows: new Array(n).fill(null),
    sumW: nanVec(n),
    kish: nanVec(n),
    lambda: nanVec(n),
    beta: nanVec(n),
    poolSize: nanVec(n),
  };
  if (o.kernel) {
    const rows = weights.rows as (Float64Array | null)[];
    const from = calIndex(cal, "1970-01");
    const lam = weights.lambda as Float64Array;
    for (let t = from; t < n; t++) {
      const len = t - 12 - WF + 1;
      const row = new Float64Array(len);
      for (let j = 0; j < len; j++) row[j] = Math.exp(-((z[0][t] - z[0][WF + j]) ** 2));
      rows[t] = row;
      lam[t] = 0.5;
    }
  }
  const mVec = (x: number) => new Float64Array(n).fill(x);
  const derived: TargetDerived = {
    trRaw: TARGET_IDS.map(() => nanVec(n)),
    tr: TARGET_IDS.map(() => nanVec(n)),
    trMed: TARGET_IDS.map(() => nanVec(n)),
    trScale: TARGET_IDS.map(() => nanVec(n)),
    m: TARGET_IDS.map((_, a) => mVec(a === EQ_DUR_INDEX ? 0 : M)),
    sigma: TARGET_IDS.map((_, a) => mVec(a === EQ_DUR_INDEX ? SIGMA * Math.SQRT2 : SIGMA)),
    outcomes: { y1, y12 },
  };
  const names = NAME_IDS.map((_, k) => {
    const v = zeros();
    for (let t = 0; t < n; t++) v[t] = Math.floor(t / 17) % NAME_IDS.length === k ? 0.65 : 0.05;
    return v;
  });
  const memberships: Memberships = { names, axisP: [0, 1, 2, 3].map(() => mVec(0.5)), flagged: new Uint8Array(n) };
  const pre = precompute({
    variant: "base",
    cal,
    scores,
    weights,
    novelty: { stat: nanVec(n), pct: nanVec(n), unusual: new Uint8Array(n) },
    derived,
    memberships,
    targetsOkAtD: Object.fromEntries(TARGET_IDS.map((id) => [id, true])) as Record<TargetId, boolean>,
  });
  return { cal, pre, y: { y1, y12 }, derived, z };
}

export function noLive(): TargetEvaluation["live"][] {
  return TARGET_IDS.map(() => ({ months: 0, icU: null, callOutcomes: [] }));
}

export const NO_FLAGS = TARGET_IDS.map(() => false);

/** A calibration file the gate accepts: the current method, every gated test exercised. */
export function validCalibration(): CalibrationFile {
  return {
    configSha256: CONFIG_SHA256,
    codeRev: "x",
    createdAt: "2026-12-01T00:00:00Z",
    datasets: CONFIG.evaluation.calibration.minDatasets,
    drawStride: CONFIG.evaluation.calibration.drawStride,
    directions: [...CONFIG.evaluation.calibration.directions],
    seconds: 1,
    method: CALIBRATION_METHOD,
    tests: GATED_TESTS.map((test) => ({ test, rejection5: 0.05, n: 500, gated: true })),
    familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: 0.01, calibrated: true }],
    pass: true,
    undersize: [],
    runRule: CONFIG.evaluation.calibration.runRule,
  };
}

/**
 * validCalibration with some gated tests' rejection rates replaced (amendment
 * A9: a rate above maxRejection makes the test oversize; the file stays
 * accepted). Its own `oversize` list is left empty on purpose: the gate
 * recomputes it from the test rows.
 */
export function calibrationWithRates(rates: Readonly<Record<string, number>>): CalibrationFile {
  const file = validCalibration();
  return { ...file, tests: file.tests.map((t) => (t.test in rates ? { ...t, rejection5: rates[t.test] } : t)), oversize: [] };
}

export function finiteDeep(x: unknown, path: string): void {
  if (typeof x === "number") assert.ok(Number.isFinite(x), `${path} = ${x}`);
  else if (Array.isArray(x)) x.forEach((v, i) => finiteDeep(v, `${path}[${i}]`));
  else if (x && typeof x === "object" && !ArrayBuffer.isView(x)) for (const [k, v] of Object.entries(x)) finiteDeep(v, `${path}.${k}`);
}


export function returnsBook(cal: Calendar, rEq: number): ReturnsBook {
  const n = cal.n;
  const r = TARGET_IDS.map((_, a) => new Float64Array(n).fill(a === TARGET_INDEX.EQ ? rEq : 0.002));
  return {
    cal,
    blind: false,
    spliceShift: 0,
    cash: new Float64Array(n),
    parBond: new Float64Array(n),
    r,
    rPred: r,
    availableAtD: TARGET_IDS.map(() => true),
    segment: TARGET_IDS.map(() => new Int8Array(n)),
    tailFrom: TARGET_IDS.map(() => 0),
    stale: TARGET_IDS.map(() => null),
    splices: [],
  };
}

export function macroFixture(fx: Fixture): MacroResult {
  const n = fx.cal.n;
  const r = rng(77);
  const prepared = {} as Record<MacroOutcomeId, MacroPrepared>;
  const runs = {} as Record<MacroOutcomeId, MacroResult["runs"][MacroOutcomeId]>;
  for (const id of MACRO_OUTCOME_IDS) {
    // a degenerate outcome (never 1) keeps macro.runMacro off its logit refits: the macro family's own
    // cost is macro.ts's, and its statistics are tested in macro.test.ts
    const x = ar1(n, r, 0.9);
    const outcome = nanVec(n);
    for (let t = 0; t < n - 12; t++) outcome[t] = 0;
    prepared[id] = { id, window: fx.pre.windows.macro, outcome, eligible: new Uint8Array(n).fill(1), X: [new Float64Array(n).fill(1), x], onsets: [] };
    runs[id] = runMacro(prepared[id], fx.pre.weights, { detail: true });
  }
  return { prepared, runs, loro: [], reliability: { rec: [], inf: [] }, nber: [] };
}

export function pricingFixture(fx: Fixture): PricingResult {
  const n = fx.cal.n;
  const r = rng(78);
  const prepared = {} as Record<PricingId, PricingPrepared>;
  const runs = {} as Record<PricingId, PricingResult["runs"][PricingId]>;
  for (const id of PRICING_IDS) {
    const row = CONFIG.pricing.rows.find((x) => x.id === id);
    assert.ok(row);
    const knownLag = row.outcome.knownLag;
    const level = ar1(n, r, 0.95);
    const outcome = nanVec(n);
    for (let t = 0; t + knownLag < n; t++) outcome[t] = 0.3 * level[t] + gauss(r);
    const dataX = row.dataOnly.map((term) => (term.term === "const" ? new Float64Array(n).fill(1) : ar1(n, r, 0.9)));
    prepared[id] = {
      id,
      unit: id === "policy" ? "bp" : "pp",
      window: fx.pre.windows.pricing[id],
      knownLag,
      outcome,
      level,
      levelLag: 1,
      dataX,
      mktX: [ar1(n, r, 0.9)],
      impliedX: id === "policy" ? [new Float64Array(n).fill(1), ar1(n, r, 0.9)] : null,
      context: null,
    };
    runs[id] = runPricing(prepared[id]);
  }
  return { prepared, runs, cal: fx.cal };
}
