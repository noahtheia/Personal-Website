// Unit tests for lib/regime/takeaways.ts on synthetic data only (no cache
// read, no return series: the other modules' functions are replaced through
// TakeawayInputs.deps). Run: node --experimental-strip-types --test lib/regime/takeaways.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import { engineCalendar, nanVec, TARGET_INDEX } from "./engine-types.ts";
import type { Chip, DataHealth, EvaluationResult, Precomputed, RegimeResult, ReturnsBook, TargetEvaluation, Vec } from "./engine-types.ts";
import { BLOCK_IDS, NAME_IDS, PRIMITIVE_TARGET_IDS, TARGET_IDS } from "./ids.ts";
import { CardSchema, TargetRowSchema, TriggerSchema } from "./schema.ts";
import type { Card, MacroOutcome, PricingRow, RegimeNow, WhyLine } from "./schema.ts";
import { fmtLimitPct, fmtRateNearLimit } from "./rate-text.ts";
import { conflictsFor, expectedFalseCalls, operativeClause, ordinal, oversizeReason, oversizeRungClause, runTakeaways, statusFor, type TakeawayDeps, type TakeawayInputs } from "./takeaways.ts";
import type { Grade, Month, TargetId } from "./types.ts";

const D: Month = "2026-11";
const CAL = engineCalendar(D);
const N = CAL.n;
const T = N - 1;
const SIGMA = 0.04;
const SQRT12 = Math.sqrt(12);
const MINUS = "\u2212";

const vecAt = (x: number): Vec => {
  const v = nanVec(N);
  v[T] = x;
  return v;
};
const vecConst = (x: number): Vec => new Float64Array(N).fill(x);

// ---------------------------------------------------------------- synthetic scenario

type Spec = {
  grade?: Grade;
  gradeUncapped?: Grade;
  isCall?: boolean;
  isWatch?: boolean;
  s?: number;
  tilt?: number;
  f12?: number;
  f1?: number;
  q?: number;
  pWY?: number;
  pct1?: number;
  pct12?: number;
  revisionDependent?: boolean;
  icA?: number;
  calibrationOversize?: boolean;
};

type Scenario = {
  specs?: Partial<Record<TargetId, Spec>>;
  operative?: (1 | 2 | 3 | 4)[];
  systemGate?: boolean;
  calibrationOk?: boolean;
  systemDemoted?: boolean;
  previous?: RegimeNow | null;
  staleTargets?: TargetId[];
  stale?: DataHealth["stale"];
  names?: Partial<Record<(typeof NAME_IDS)[number], number>>;
  /** The accepted calibration's oversize lists (amendment A9). */
  oversize?: EvaluationResult["calibration"]["oversize"];
};

const LABELS = Object.fromEntries(CONFIG.regimes.names.map((n) => [n.id, n.label])) as Record<string, string>;

function namesFrom(over: Scenario["names"]): RegimeNow["regime"]["names"] {
  const ps: Record<string, number> = { overheating: 0.41, goldilocks: 0.17, late_cycle: 0.24, disinflationary_slowdown: 0.06, stagflation: 0.04, downturn: 0.03, reflation: 0.03, early_recovery: 0.02, ...over };
  return NAME_IDS.map((id) => ({ id, label: LABELS[id], p: ps[id] }));
}

const CHIPS: Chip[] = [
  { id: "policy", label: "Policy stance", word: "restrictive", z: 0.74, native: "Real fed funds 1.3%", obsMonth: D },
  { id: "pricedPath", label: "Priced path", word: "pricing hikes", z: null, native: `+40 bp over 12 months priced (1y Treasury ${MINUS} fed funds, Nov month-end); 2y ${MINUS} fed funds +25 bp`, obsMonth: D },
  { id: "valuationEq", label: "Equities vs bonds", word: "rich", z: -0.9, native: "earnings yield gap", obsMonth: D },
  { id: "valuationBond", label: "Bonds", word: "fair", z: 0.1, native: "real yield", obsMonth: D },
  { id: "valuationCredit", label: "Credit", word: "rich", z: -1.3, native: "Baa − Aaa", obsMonth: D },
  { id: "stress", label: "Stress", word: "calm", z: 0.3, native: "vol", obsMonth: D },
  { id: "marketsGrowth", label: "Markets vs data: growth", word: "markets price stronger", z: null, native: "Gap +0.2 pp", obsMonth: D },
  { id: "marketsInflation", label: "Markets vs data: inflation", word: "markets price weaker", z: null, native: `Gap ${MINUS}0.3 pp`, obsMonth: D },
  { id: "marketsPolicy", label: "Markets vs data: policy", word: "in line", z: null, native: "Gap +15 bp", obsMonth: D },
  { id: "novelty", label: "Novelty", word: "typical", z: null, native: "62nd percentile of past distances", obsMonth: D },
];

function pricingRow(id: "growth" | "inflation" | "policy", gap: number, flagged: boolean): PricingRow {
  const unit = id === "policy" ? "bp" : "pp";
  return { id, unit, now: 2, obsMonth: D, marketImplied: gap, dataOnly: 0, gap, flagged, badge: false, pPen: 0.4, convergenceShare: 0.5, sentence: `${id} row` };
}
const PRICING_ROWS: Record<string, PricingRow> = { growth: pricingRow("growth", 0.2, true), inflation: pricingRow("inflation", -0.3, true), policy: pricingRow("policy", 15, false) };

function macroOutcome(id: "rec" | "inf"): MacroOutcome {
  return { p: id === "rec" ? 0.08 : 0.62, benchmark: 0.11, baseRate: 0.15, supported: false, dBrier: -0.002, pPen: 0.62, loro: id === "rec" ? false : null, sentence: `${id} line` };
}

function specOf(sc: Scenario, id: TargetId): Required<Spec> {
  const sp = sc.specs?.[id] ?? {};
  const s = sp.s ?? 0.3;
  const f12 = sp.f12 ?? 0.2 * s;
  const grade = sp.grade ?? "none";
  return {
    grade,
    gradeUncapped: sp.gradeUncapped ?? grade,
    isCall: sp.isCall ?? false,
    isWatch: sp.isWatch ?? false,
    s,
    tilt: sp.tilt ?? (s >= 0 ? 0.4 : -0.4),
    f12,
    f1: sp.f1 ?? f12,
    q: sp.q ?? (grade === "moderate" || grade === "strong" ? 0.07 : 0.5),
    pWY: sp.pWY ?? 0.03,
    pct1: sp.pct1 ?? 60,
    pct12: sp.pct12 ?? (grade === "moderate" || grade === "strong" ? 93 : 50),
    revisionDependent: sp.revisionDependent ?? false,
    icA: sp.icA ?? 0.02,
    calibrationOversize: sp.calibrationOversize ?? false,
  };
}

function targetEvaluation(id: TargetId, sp: Required<Spec>): TargetEvaluation {
  const sign: 1 | -1 = sp.s < 0 ? -1 : 1;
  const spells = Array.from({ length: 10 }, (_, i) => ({ start: "1980-01", end: "1980-06", sign, meanYSign: (i < 8 ? sign : -sign) as 1 | -1, meanVsNormalPp: 2 * sign }));
  return {
    id,
    start: "1972-01",
    h1: { icU: 0.04, pct: sp.pct1, p: 0.01, pWY: sp.pWY, pPen: 0.05, q: sp.q },
    h12: { icU: 0.03, pct: sp.pct12, p: 0.05 },
    icA: sp.icA,
    icB: 0.03,
    decades: [{ decade: "1970s", icU: 0.02 }],
    lodo: true,
    loeo: true,
    spells,
    callRecord: { spells: 14, hit: 0.71, meanVsNormalPp: -2.4 },
    nullMean: 0,
    placeboHist: Array.from({ length: 20 }, () => 5),
    placeboRange: [-0.08, 0.08],
    ctR2: 0.01,
    cwT: 1.2,
    realtimeVsRevised: { rt: 0.04, rev: 0.05, flag: sp.revisionDependent },
    spliceSensitive: false,
    flags: { nullOffCentre: false, revisionDependent: sp.revisionDependent, spliceSensitive: false, novelty: false, calibrationOversize: sp.calibrationOversize },
    grade: sp.grade,
    gradeUncapped: sp.gradeUncapped,
    gates: [],
    isCall: sp.isCall,
    isWatch: sp.isWatch,
    live: { months: 0, icU: null, callOutcomes: [] },
  };
}

/** Builds TakeawayInputs; tilts are chosen so EQ_DUR = EQ − DUR, and the fakes split each tilt 70% linear (4 lines) and 30% regime context. */
function makeInputs(sc: Scenario = {}): TakeawayInputs {
  const specs = Object.fromEntries(TARGET_IDS.map((id) => [id, specOf(sc, id)])) as Record<TargetId, Required<Spec>>;
  specs.EQ_DUR.tilt = specs.EQ.tilt - specs.DUR.tilt;
  const operative = sc.operative ?? [1, 2, 4];
  const e1 = PRIMITIVE_TARGET_IDS.map(() => nanVec(N));
  const tiltOfE = (e: Vec): number => specs[PRIMITIVE_TARGET_IDS[e1.indexOf(e)]].tilt;
  const ctxScale = 100 * SIGMA * SQRT12;

  const evaluation = {
    calibration: { ok: sc.calibrationOk ?? true, reason: null, oversize: sc.oversize ?? { rungs: [], targets: [] } },
    systemGate: sc.systemGate ?? true,
    operative,
    ladder: [],
    targets: TARGET_IDS.map((id) => targetEvaluation(id, specs[id])),
    observed: {
      operative,
      mask: 3,
      b: [vecAt(0.1), vecAt(0.2)],
      b3: [vecAt(0.1), vecAt(0.2)],
      e: [PRIMITIVE_TARGET_IDS.map(() => nanVec(N)), e1],
      A: [[], []],
      f1: TARGET_IDS.map((id) => vecAt(specs[id].f1)),
      f12: TARGET_IDS.map((id) => vecAt(specs[id].f12)),
      s: TARGET_IDS.map((id) => vecAt(specs[id].s)),
      tiltPp12: TARGET_IDS.map((id) => vecAt(specs[id].tilt)),
      normalPp12: TARGET_IDS.map(() => vecAt(1.4)),
    },
    scoreKind: "call-strength",
    scores: TARGET_IDS.map((id) => vecAt(specs[id].s)),
    systemDemoted: sc.systemDemoted ?? false,
    demotions: [],
    status: [],
    noCallShare: 0.62,
    macro: {
      rec: { id: "macro:rec", stat: 0, pct: 40, p: 0.5, pPen: 0.62, pHolm: 1, nullMean: 0, supported: false, loroOk: false },
      inf: { id: "macro:inf", stat: 0, pct: 40, p: 0.5, pPen: 0.62, pHolm: 1, nullMean: 0, supported: false, loroOk: null },
    },
    pricing: {
      growth: { id: "pricing:growth", stat: 0, pct: 70, p: 0.3, pPen: 0.4, pHolm: 1, nullMean: 0, badge: false },
      inflation: { id: "pricing:inflation", stat: 0, pct: 70, p: 0.3, pPen: 0.4, pHolm: 1, nullMean: 0, badge: false },
      policy: { id: "pricing:policy", stat: 0, pct: 70, p: 0.3, pPen: 0.4, pHolm: 1, nullMean: 0, badge: false },
    },
    chance: { tests: 31, rawPasses: 5, rawExpected: [1.6, 0, 4], watch: 2, watchExpected: [1.4, 0, 3], calls: 3, callsExpected: [0.5, 0, 2], watchOnMain: true },
    power: [],
    mde: {},
    oldRule: { nominal: 0.0124, placebo: 0.03 },
    draws: [],
  } as unknown as EvaluationResult;

  const pre = {
    cal: CAL,
    variant: "base",
    m: TARGET_IDS.map(() => vecConst(0.005)),
    sigma: TARGET_IDS.map(() => vecConst(SIGMA)),
    novelty: { stat: nanVec(N), pct: nanVec(N), unusual: new Uint8Array(N) },
    scores: {},
    weights: {},
    memberships: {},
  } as unknown as Precomputed;

  const staleSet = new Set(sc.staleTargets ?? []);
  const health = {
    D,
    coordsOk: {},
    targetsOk: Object.fromEntries(TARGET_IDS.map((id) => [id, !staleSet.has(id)])),
    stale: sc.stale ?? [],
    stateSplices: [],
    firstStateMonths: [],
    official: true,
  } as unknown as DataHealth;

  const names = namesFrom(sc.names);
  const modal = names.reduce((a, b) => (b.p > a.p ? b : a)).id;
  const regimes = { now: { names, modal, display: "numeric", chips: CHIPS } } as unknown as RegimeResult;
  const returns = { cal: CAL, blind: true, stale: TARGET_IDS.map(() => null) } as unknown as ReturnsBook;

  const line = (block: WhyLine["block"], coord: WhyLine["coord"], pp: number): WhyLine => ({ block, chip: `${block} · chip`, coord, native: `${coord} reading`, obsMonth: D, pp });
  const deps: Partial<TakeawayDeps> = {
    contributions: (args) => {
      const tl = specs[args.a].tilt;
      return [line("trend", "TR", 0.4 * tl), line("growth", "g_mom", 0.2 * tl), line("policy", "p_mom", 0.1 * tl - 0.01), line("inflation", "i_mom", 0.01)];
    },
    spreadContributions: (eq, dur) => [...eq.map((l) => ({ ...l, chip: `US equities: ${l.chip}` })), ...dur.map((l) => ({ ...l, chip: `7-10y Treasuries: ${l.chip}`, pp: -l.pp }))],
    shapleyBlocks: (_m, _w, e) => e.map((v) => Object.fromEntries(BLOCK_IDS.map((b) => [b, (0.3 * tiltOfE(v)) / ctxScale / BLOCK_IDS.length])) as Record<(typeof BLOCK_IDS)[number], number>),
    piDecomposition: (_w, _m, e) => NAME_IDS.map((name) => ({ name, pi: name === "overheating" ? 0.5 : 0, A: name === "overheating" ? (0.6 * tiltOfE(e)) / ctxScale : 0 })),
    triggers: (args) => ({ triggers: [{ coord: "TR", now: `${args.a} trend`, threshold: "turns", effect: args.effects[0], nextRelease: "month-end" }], nearest: null }),
    spreadTriggers: () => [],
    range80: () => ({ range: [-6.2, 4.1], spells: 9 }),
    episodeSpells: () => [],
    realised12Pp: () => 1,
    macroOutcomeAt: (id) => macroOutcome(id),
    pricingRowAt: (id) => PRICING_ROWS[id],
  };

  return {
    D,
    runDate: "2026-12-21",
    panel: {} as TakeawayInputs["panel"],
    derived: {} as TakeawayInputs["derived"],
    pre,
    matrix: {} as TakeawayInputs["matrix"],
    evaluation,
    regimes,
    analog: {} as TakeawayInputs["analog"],
    macro: {} as TakeawayInputs["macro"],
    pricing: {} as TakeawayInputs["pricing"],
    health,
    previousNow: sc.previous ?? null,
    returns,
    deps,
  };
}

/** A previous card (only the fields statusFor and sinceLastMonth read are meaningful). */
function prevCard(target: TargetId, kind: "call" | "watch", grade: Grade, direction: Card["direction"], since: Month): Card {
  return {
    target,
    kind,
    headline: "",
    direction,
    tiltPp12: direction === "overweight" ? 1 : -1,
    normalPp12: 1,
    range80: null,
    rangeSpells: 0,
    grade,
    basis: "",
    status: { kind: "unchanged", since },
    size: { units: kind === "watch" ? 0 : grade === "strong" ? 1 : 0.5, activeWeightPct: 1 },
    why: [],
    regimeContext: null,
    conflicts: [],
    triggers: [],
    record: { spells: 0, hit: 0, meanVsNormalPp: 0, liveMonths: 0, liveIcU: null },
    flags: [],
  };
}

function previousNow(month: Month, calls: Card[], watch: Card[], names: Scenario["names"], sinceLastMonth: string[] = []): RegimeNow {
  const list = namesFrom(names);
  const modal = list.reduce((a, b) => (b.p > a.p ? b : a)).id;
  return {
    meta: { decisionMonth: month },
    verdict: { sinceLastMonth },
    calls,
    watch,
    regime: { names: list, modal },
  } as unknown as RegimeNow;
}

/** The calls scenario of the fixtures: DUR, CD, AU calls; EQ, IG Watch; operative rungs 1, 2, 4. */
const CALLS_SPECS: Scenario["specs"] = {
  DUR: { grade: "moderate", isCall: true, s: -1.3, tilt: -1.8, f12: -0.3 },
  CD: { grade: "moderate", isCall: true, s: 1.1, tilt: 2.2, f12: 0.25, revisionDependent: true },
  AU: { grade: "moderate", isCall: true, s: 1.0, tilt: 3.1, f12: 0.2 },
  EQ: { grade: "watch", isWatch: true, s: -1.2, tilt: -1.9, q: 0.24, pct1: 93 },
  IG: { grade: "watch", isWatch: true, s: -0.8, tilt: -0.6, pct1: 85, pct12: 91 },
};

const issues = (r: { success: boolean; error?: { issues: { path: (string | number)[]; message: string }[] } }) =>
  r.success ? "" : (r.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");

// ---------------------------------------------------------------- verdict kinds and sentences

test("verdict calls: sentence, cards and rows agree", () => {
  const res = runTakeaways(makeInputs({ specs: CALLS_SPECS }));
  assert.equal(res.verdict.kind, "calls");
  assert.equal(res.verdict.sentence, "Three asset calls clear the bar this month. Operative: price trend, macro momentum and regime context; valuation adds nothing that clears the bar beyond them.");
  assert.deepEqual(res.verdict.operativeRungs, [1, 2, 4]);
  assert.deepEqual(
    res.calls.map((c) => c.target),
    ["DUR", "CD", "AU"],
  );
  assert.deepEqual(
    res.watch.map((c) => c.target),
    ["EQ", "IG"],
  );
  assert.equal(res.noCall, null);
  for (const r of res.targets) assert.equal(r.isCall, ["DUR", "CD", "AU"].includes(r.id), r.id);
  assert.deepEqual(res.verdict.chance.rawExpected, { mean: 1.6, lo: 0, hi: 4 });
  assert.ok(Math.abs(res.verdict.chance.expectedFalseCalls - 0.21) < 1e-12);
  for (const c of [...res.calls, ...res.watch]) assert.equal(issues(CardSchema.safeParse(c)), "", c.target);
  for (const r of res.targets) assert.equal(issues(TargetRowSchema.safeParse(r)), "", r.id);
});

test("verdict no-call: sentence and no-call card", () => {
  const res = runTakeaways(
    makeInputs({
      operative: [1],
      specs: { DUR: { grade: "moderate", s: -0.6, tilt: -0.9 }, EQ: { grade: "watch", isWatch: true, s: -1.2, q: 0.24, pct12: 71 } },
    }),
  );
  assert.equal(res.verdict.kind, "no-call");
  assert.equal(res.verdict.sentence, "No asset call clears the bar this month: no tactical tilt is supported. Operative: price trend only; the macro state adds nothing that clears the bar beyond it.");
  assert.equal(res.calls.length, 0);
  assert.ok(res.noCall);
  assert.equal(res.noCall.noCallShare, 0.62);
});

test("verdict no-edge: system gate, calibration and demotion; no tilts, grades or Watch", () => {
  const cases: [Scenario, string][] = [
    [{ systemGate: false }, "No demonstrated edge: no signal layer beats chance out of sample. No tactical tilt is supported; the regime and pricing below are descriptive."],
    [{ calibrationOk: false }, "No demonstrated edge: calibration failed or missing. No tactical tilt is supported; the regime and pricing below are descriptive."],
    [{ systemDemoted: true }, "No demonstrated edge: the live record no longer supports the signal layer. No tactical tilt is supported; the regime and pricing below are descriptive."],
  ];
  for (const [sc, sentence] of cases) {
    const res = runTakeaways(makeInputs({ ...sc, specs: CALLS_SPECS }));
    assert.equal(res.verdict.kind, "no-edge");
    assert.equal(res.verdict.sentence, sentence);
    assert.deepEqual(res.verdict.operativeRungs, []);
    assert.equal(res.calls.length, 0);
    assert.equal(res.watch.length, 0);
    assert.equal(res.noCall, null);
    for (const r of res.targets) {
      assert.equal(r.tiltPp12, 0, r.id);
      assert.equal(r.grade, "none", r.id);
      assert.equal(r.isCall, false, r.id);
      assert.deepEqual(r.why, []);
      assert.equal(r.shapleyPp, null);
    }
  }
});

test("operativeClause", () => {
  assert.equal(operativeClause([1]), "Operative: price trend only; the macro state adds nothing that clears the bar beyond it.");
  assert.equal(operativeClause([1, 2, 4]), "Operative: price trend, macro momentum and regime context; valuation adds nothing that clears the bar beyond them.");
  assert.equal(operativeClause([1, 2]), "Operative: price trend and macro momentum; valuation and regime context add nothing that clears the bar beyond them.");
  assert.equal(operativeClause([4, 1, 3, 2]), "Operative: price trend, macro momentum, valuation and regime context.");
  assert.equal(operativeClause([2]), "Operative: macro momentum only; price trend, valuation and regime context add nothing that clears the bar beyond it.");
  assert.equal(operativeClause([]), "");
  // amendment A9: an oversize rung is not said to "add nothing that clears the bar"; it is named with its rate instead
  assert.equal(
    operativeClause([1], [{ rung: 3, rejection5: 0.0812 }]),
    "Operative: price trend only; macro momentum and regime context add nothing that clears the bar beyond it. Valuation is not counted: its test fires too often on pure noise (8.1% against a 7.5% limit).",
  );
  assert.equal(
    operativeClause([2, 4], [
      { rung: 3, rejection5: 0.079 },
      { rung: 1, rejection5: 0.0812 },
    ]),
    "Operative: macro momentum and regime context. Price trend and valuation are not counted: their tests fire too often on pure noise (8.1% and 7.9% against a 7.5% limit).",
  );
  assert.equal(operativeClause([1, 2, 4], [{ rung: 3, rejection5: 0.0812 }]), "Operative: price trend, macro momentum and regime context. Valuation is not counted: its test fires too often on pure noise (8.1% against a 7.5% limit).");
  assert.equal(operativeClause([1, 2, 4], []), operativeClause([1, 2, 4]));
  assert.equal(operativeClause([], [{ rung: 3, rejection5: 0.0812 }]), "");
  assert.equal(oversizeRungClause([]), "");
  // A9 review (A9-TEXT-1, INT-A9-2): a rate just above the limit never reads as equal to it
  assert.equal(oversizeRungClause([{ rung: 3, rejection5: 49 / 650 }]), "Valuation is not counted: its test fires too often on pure noise (7.54% against a 7.5% limit).");
  assert.equal(
    oversizeRungClause([
      { rung: 1, rejection5: 0.0812 },
      { rung: 3, rejection5: 0.07501 },
    ]),
    "Price trend and valuation are not counted: their tests fire too often on pure noise (8.1% and 7.501% against a 7.5% limit).",
  );
  assert.equal(oversizeReason(0.0752), "its test fires too often on pure noise (7.52% against a 7.5% limit), so it can be on Watch but not a call");
  assert.equal(oversizeReason(0.0812, false), "its test fires too often on pure noise (8.1% against a 7.5% limit)");
  assert.equal(oversizeReason(null), "its test fires too often on pure noise (more than the 7.5% limit), so it can be on Watch but not a call");
});

test("rate-text: a rate beside its limit never reads as equal to it unless it is (A9 review)", () => {
  const L = 0.075;
  assert.equal(fmtLimitPct(L), "7.5%");
  assert.deepEqual(
    [0.0812, 0.0752, 0.0754, 49 / 650, 188 / 2500, 0.07501, 0.0749, 0.075, 0.0755, 0.0745, 0.2, 0].map((r) => fmtRateNearLimit(r, L)),
    ["8.1%", "7.52%", "7.54%", "7.54%", "7.52%", "7.501%", "7.49%", "7.5%", "7.6%", "7.45%", "20.0%", "0.0%"],
  );
  assert.equal(fmtRateNearLimit(NaN, L), "");
});

test("amendment A9: an oversize target is on Watch, never a call, with the flag and a plain-words lack; oversize rungs in the verdict", () => {
  const oversize = { rungs: [{ rung: 3 as const, rejection5: 0.0812 }], targets: [{ target: "EQ" as const, rejection5: 0.081 }] };
  // EQ reaches Moderate uncapped but its test is oversize: capped at Watch, a Watch card with the flag
  const res = runTakeaways(
    makeInputs({
      oversize,
      specs: { ...CALLS_SPECS, EQ: { grade: "watch", gradeUncapped: "moderate", isWatch: true, s: -1.2, tilt: -1.9, q: 0.07, pct1: 93, pct12: 93, calibrationOversize: true } },
    }),
  );
  assert.equal(res.verdict.kind, "calls");
  assert.equal(res.verdict.sentence, "Three asset calls clear the bar this month. Operative: price trend, macro momentum and regime context. Valuation is not counted: its test fires too often on pure noise (8.1% against a 7.5% limit).");
  assert.ok(!res.calls.some((c) => c.target === "EQ"));
  const eq = res.watch.find((c) => c.target === "EQ");
  assert.ok(eq);
  assert.deepEqual(eq.flags, ["calibration oversize"]);
  assert.equal(eq.flags[0], CONFIG.evaluation.calibration.onOversize.flag);
  assert.equal(eq.basis, "placebo 93rd at h = 1, not a call: its test fires too often on pure noise (8.1% against a 7.5% limit)");
  assert.equal(issues(CardSchema.safeParse(eq)), "");
  for (const c of [...res.calls, ...res.watch].filter((x) => x.target !== "EQ")) assert.ok(!c.flags.includes("calibration oversize"), c.target);

  // the no-call card explains the cap in plain words, first among the caps, and does not call it a demotion
  const nc = runTakeaways(
    makeInputs({
      operative: [1],
      oversize: { rungs: [], targets: [{ target: "EQ", rejection5: 0.081 }] },
      specs: { EQ: { grade: "watch", gradeUncapped: "moderate", isWatch: true, s: -1.2, tilt: -1.9, q: 0.07, pct1: 93, pct12: 93, calibrationOversize: true } },
    }),
  );
  assert.equal(nc.verdict.kind, "no-call");
  assert.ok(nc.noCall);
  const near = nc.noCall.nearest.find((x) => x.target === "EQ");
  assert.ok(near);
  assert.deepEqual(near.lacks, ["its test fires too often on pure noise (8.1% against a 7.5% limit), so it can be on Watch but not a call"]);
  assert.equal(near.trigger, null, "strength is not the only thing missing: no qualify trigger");
  const card = nc.watch.find((c) => c.target === "EQ");
  assert.deepEqual(card?.flags, ["calibration oversize"]);
  // both flags, in a fixed order
  const both = runTakeaways(
    makeInputs({
      operative: [1],
      oversize: { rungs: [], targets: [{ target: "EQ", rejection5: 0.081 }] },
      specs: { EQ: { grade: "watch", gradeUncapped: "moderate", isWatch: true, s: -1.2, tilt: -1.9, q: 0.07, pct1: 93, pct12: 93, calibrationOversize: true, revisionDependent: true } },
    }),
  );
  assert.deepEqual(both.watch.find((c) => c.target === "EQ")?.flags, ["revision-dependent", "calibration oversize"]);

  // the gate closed with an oversize rung: the no-edge sentence says which rung is not counted and why
  const closed = runTakeaways(makeInputs({ systemGate: false, oversize: { rungs: [{ rung: 1, rejection5: 0.0812 }], targets: [] }, specs: CALLS_SPECS }));
  assert.equal(closed.verdict.kind, "no-edge");
  assert.equal(closed.verdict.sentence, "No demonstrated edge: no signal layer beats chance out of sample. Price trend is not counted: its test fires too often on pure noise (8.1% against a 7.5% limit). No tactical tilt is supported; the regime and pricing below are descriptive.");
});

// ---------------------------------------------------------------- card limit, ordering, EQ_DUR

test("at most 5 call cards, ordered by grade then |f12|", () => {
  const res = runTakeaways(
    makeInputs({
      specs: {
        EQ: { grade: "strong", isCall: true, s: 1.5, f12: 0.1 },
        DUR: { grade: "moderate", isCall: true, s: -1.4, f12: -0.5 },
        IG: { grade: "moderate", isCall: true, s: 1.2, f12: 0.3 },
        HY: { grade: "moderate", isCall: true, s: 1.1, f12: 0.2 },
        CD: { grade: "strong", isCall: true, s: 1.6, f12: 0.4 },
        SL: { grade: "moderate", isCall: true, s: 0.9, f12: 0.1 },
        CM: { grade: "moderate", isCall: true, s: 0.8, f12: 0.05 },
      },
    }),
  );
  assert.equal(res.calls.length, CONFIG.calls.maxCards);
  assert.deepEqual(
    res.calls.map((c) => c.target),
    ["CD", "EQ", "DUR", "IG", "HY"],
  );
  assert.equal(res.verdict.sentence.split(".")[0], "Five asset calls clear the bar this month");
  const row = (id: TargetId) => res.targets[TARGET_INDEX[id]];
  assert.equal(row("SL").isCall, false);
  assert.equal(row("CM").isCall, false);
  assert.equal(row("CD").isCall, true);
  // Strong calls quote the family-wise p; sizes follow the grade.
  assert.match(res.calls[0].basis, /^placebo 60th, family-wise p 0\.03 after search penalty · /);
  assert.equal(res.calls[0].size.units, 1);
  assert.equal(res.calls[2].size.units, 0.5);
});

test("EQ_DUR is a call only when neither leg is", () => {
  const spread: Spec = { grade: "strong", isCall: true, s: 2, f12: 0.9 };
  const withLeg = runTakeaways(makeInputs({ specs: { EQ: { grade: "moderate", isCall: true, s: 1.2, tilt: 2 }, EQ_DUR: spread } }));
  assert.deepEqual(
    withLeg.calls.map((c) => c.target),
    ["EQ"],
  );
  assert.equal(withLeg.targets[TARGET_INDEX.EQ_DUR].isCall, false);
  const alone = runTakeaways(makeInputs({ specs: { EQ: { s: 0.3, tilt: 1 }, EQ_DUR: spread } }));
  assert.deepEqual(
    alone.calls.map((c) => c.target),
    ["EQ_DUR"],
  );
  assert.equal(alone.calls[0].headline, "Overweight Equities vs bonds, next 12 months");
  assert.equal(issues(CardSchema.safeParse(alone.calls[0])), "");
});

// ---------------------------------------------------------------- tilt decomposition, stale targets

test("why + Σ shapleyPp = tiltPp12 at full precision for every row (EQ_DUR included)", () => {
  const res = runTakeaways(makeInputs({ specs: CALLS_SPECS }));
  let checked = 0;
  for (const r of res.targets) {
    if (r.tiltPp12 === 0) continue;
    assert.ok(r.shapleyPp, `${r.id} has a Shapley split under rung 4`);
    const sum = r.why.reduce((a, w) => a + w.pp, 0) + BLOCK_IDS.reduce((a, b) => a + (r.shapleyPp as Record<string, number>)[b], 0);
    assert.ok(Math.abs(sum - r.tiltPp12) < 1e-9, `${r.id}: ${sum} vs ${r.tiltPp12}`);
    checked++;
  }
  assert.equal(checked, TARGET_IDS.length);
  // Cards show the row's line objects (largest |pp| first; the 4th line only if visible at 1 dp).
  const dur = res.calls.find((c) => c.target === "DUR");
  assert.ok(dur);
  const row = res.targets[TARGET_INDEX.DUR];
  assert.equal(dur.why.length, 3);
  for (const w of dur.why) assert.ok(row.why.includes(w));
  assert.ok(Math.abs(dur.why[0].pp) >= Math.abs(dur.why[1].pp));
  // Regime split in pp per name, rung 4 operative.
  assert.ok(dur.regimeContext);
  assert.equal(dur.regimeContext[0].name, "overheating");
  assert.ok(Math.abs(dur.regimeContext[0].pp - 0.3 * -1.8) < 1e-9);
  // Without rung 4: no Shapley split and no regime split.
  const noR4 = runTakeaways(makeInputs({ specs: CALLS_SPECS, operative: [1, 2] }));
  for (const r of noR4.targets) assert.equal(r.shapleyPp, null);
  for (const c of noR4.calls) assert.equal(c.regimeContext, null);
});

test("stale targets carry no tilt and are never cards; a stale leg makes EQ_DUR stale", () => {
  const prev = previousNow("2026-10", [], [], {});
  const res = runTakeaways(
    makeInputs({
      specs: { ...CALLS_SPECS, HY: { grade: "moderate", isCall: true, s: 1.4, tilt: 1.5 } },
      staleTargets: ["HY", "EQ"],
      stale: [{ id: "VWEHX", expected: "2026-11", last: "2026-10", core: false, affects: ["HY"] }],
      previous: prev,
    }),
  );
  for (const id of ["HY", "EQ", "EQ_DUR"] as const) {
    const r = res.targets[TARGET_INDEX[id]];
    assert.equal(r.status, "stale", id);
    assert.equal(r.tiltPp12, 0, id);
    assert.equal(r.isCall, false, id);
    assert.deepEqual(r.why, []);
  }
  assert.ok(!res.calls.some((c) => c.target === "HY"));
  assert.ok(!res.watch.some((c) => c.target === "EQ"));
  assert.ok(res.verdict.sinceLastMonth.includes("High yield stale: VWEHX not yet through Nov"));
  assert.ok(res.verdict.sinceLastMonth.some((l) => l.startsWith("US equities stale: ")));
  assert.ok(!res.verdict.sinceLastMonth.some((l) => l.startsWith("Equities stale")));
});

// ---------------------------------------------------------------- statuses and "since last month"

test("statuses and sinceLastMonth against a previous file", () => {
  const prev = previousNow(
    "2026-10",
    [prevCard("EQ", "call", "moderate", "underweight", "2026-06"), prevCard("CD", "call", "moderate", "overweight", "2026-08")],
    [prevCard("AU", "watch", "watch", "overweight", "2026-09")],
    { overheating: 0.52, late_cycle: 0.13 },
  );
  const res = runTakeaways(makeInputs({ specs: CALLS_SPECS, previous: prev }));
  const status = (id: TargetId) => [...res.calls, ...res.watch].find((c) => c.target === id)?.status;
  assert.deepEqual(status("DUR"), { kind: "new", since: D });
  assert.deepEqual(status("CD"), { kind: "unchanged", since: "2026-08" });
  assert.deepEqual(status("AU"), { kind: "upgraded", since: D });
  assert.deepEqual(status("EQ"), { kind: "downgraded", since: D });
  assert.deepEqual(status("IG"), { kind: "new", since: D });
  assert.deepEqual(res.verdict.sinceLastMonth, ["New: underweight 7-10y Treasuries", "Upgraded: overweight gold", "Downgraded: underweight US equities (now Watch)", "Overheating 52% → 41%"]);
  // First run: nothing to compare.
  assert.deepEqual(runTakeaways(makeInputs({ specs: CALLS_SPECS })).verdict.sinceLastMonth, []);
});

test("statusFor: grade moves, direction flips and same-month rebuilds", () => {
  const prev = previousNow("2026-10", [prevCard("DUR", "call", "moderate", "underweight", "2026-05")], [], {});
  assert.deepEqual(statusFor("DUR", "call", "strong", prev, D, "underweight"), { kind: "upgraded", since: D });
  assert.deepEqual(statusFor("DUR", "call", "moderate", prev, D, "overweight"), { kind: "new", since: D });
  assert.deepEqual(statusFor("DUR", "call", "moderate", prev, D, "underweight"), { kind: "unchanged", since: "2026-05" });
  assert.deepEqual(statusFor("DUR", "watch", "watch", prev, D), { kind: "downgraded", since: D });
  assert.deepEqual(statusFor("EQ", "call", "moderate", null, D), { kind: "new", since: D });
  const rebuilt = previousNow(D, [{ ...prevCard("DUR", "call", "moderate", "underweight", D), status: { kind: "new", since: D } }], [], {});
  assert.deepEqual(statusFor("DUR", "call", "moderate", rebuilt, D, "underweight"), { kind: "new", since: D });
});

test("sinceLastMonth: dropped call with its reason, grade upgrade, new modal name", () => {
  const prev = previousNow("2026-10", [prevCard("DUR", "call", "moderate", "underweight", "2026-05"), prevCard("AU", "call", "moderate", "overweight", "2026-07")], [], { overheating: 0.2, late_cycle: 0.45 });
  const res = runTakeaways(
    makeInputs({
      previous: prev,
      specs: { DUR: { grade: "moderate", s: -0.4, tilt: -0.5 }, AU: { grade: "strong", isCall: true, s: 1.4, tilt: 2 } },
      names: { overheating: 0.2, late_cycle: 0.45 + 0.0 },
    }),
  );
  assert.ok(res.verdict.sinceLastMonth.includes("Upgraded: overweight gold (now Strong)"));
  assert.ok(res.verdict.sinceLastMonth.includes("Dropped: underweight 7-10y Treasuries (strength 0.4, below 0.5)"));
  const moved = runTakeaways(makeInputs({ previous: previousNow("2026-10", [], [], { overheating: 0.2, late_cycle: 0.45 }) }));
  assert.ok(moved.verdict.sinceLastMonth.includes("Late cycle 45% → Overheating 41%"));
});

// ---------------------------------------------------------------- no-call card, basis, conflicts

test("no-call lacks lines and the qualify trigger", () => {
  const res = runTakeaways(
    makeInputs({
      operative: [1],
      specs: {
        DUR: { grade: "moderate", s: -0.6, tilt: -0.9 },
        EQ: { grade: "watch", isWatch: true, s: -1.2, q: 0.24, pct12: 71 },
        CM: { s: 0.7, q: 0.5, pct12: 40, icA: -0.01 },
      },
    }),
  );
  assert.ok(res.noCall);
  const near = res.noCall.nearest;
  assert.deepEqual(
    near.map((x) => x.target),
    ["DUR", "EQ", "CM"],
  );
  assert.deepEqual(near[0].lacks, ["strength 0.6, below 0.75"]);
  assert.ok(near[0].trigger);
  assert.equal(near[0].trigger.effect, "qualify");
  assert.equal(issues(TriggerSchema.safeParse(near[0].trigger)), "");
  assert.deepEqual(near[1].lacks, ["q 0.24 after search penalty, above 0.10", "12-month test 71st, below 80th"]);
  assert.equal(near[1].trigger, null);
  assert.ok(near[2].lacks.includes(`IC before 2000 ${MINUS}0.010, not positive`));
  assert.ok(near[2].lacks.includes("strength 0.7, below 0.75"));
  assert.equal(near[2].trigger, null);
});

test("card basis lines (call and Watch)", () => {
  const res = runTakeaways(makeInputs({ specs: { ...CALLS_SPECS, DUR: { grade: "moderate", isCall: true, s: -1.3, tilt: -1.8, f12: -0.3, q: 0.07, pct1: 99.66 } } }));
  const card = (id: TargetId) => [...res.calls, ...res.watch].find((c) => c.target === id);
  assert.equal(card("DUR")?.basis, "placebo 99.7th, q 0.07 after search penalty · 10 of 14 strong-score spells right since 1972 · 12-month test agrees (93rd)");
  assert.equal(card("CD")?.basis, "placebo 60th, q 0.07 after search penalty · 10 of 14 strong-score spells right since 1972 · 12-month test agrees (93rd) · revision-dependent");
  assert.deepEqual(card("CD")?.flags, ["revision-dependent"]);
  assert.equal(card("EQ")?.basis, "placebo 93rd at h = 1, not a call: misses the family-wise bar (q 0.24 after search penalty)");
  assert.match(card("IG")?.basis ?? "", /^placebo 91st at h = 12, not a call/);
  assert.equal(card("DUR")?.headline, "Underweight 7-10y Treasuries vs cash, next 12 months");
  assert.equal(card("DUR")?.direction, "underweight");
});

test("conflict lines from chips, macro lines and pricing rows", () => {
  const rows = Object.values(PRICING_ROWS);
  const rec = macroOutcome("rec");
  assert.deepEqual(conflictsFor("DUR", -1, CHIPS, { rec }, rows), ["Agrees: priced path, pricing hikes (+40 bp)", `Conflicts: markets price cooler inflation than the data (${MINUS}0.3 pp)`, "Neutral: bonds fair (real yield z +0.1)"]);
  assert.deepEqual(conflictsFor("EQ", -1, CHIPS, { rec }, rows), [`Agrees: equities rich vs bonds (z ${MINUS}0.9)`, "Neutral: recession odds 8% (context, not supported)", "Conflicts: markets price firmer growth than the data (+0.2 pp)"]);
  assert.deepEqual(conflictsFor("IG", -1, CHIPS, { rec }, rows), [`Agrees: credit rich (Baa ${MINUS} Aaa z ${MINUS}1.3)`, "Neutral: stress calm", "Neutral: recession odds 8% (context, not supported)"]);
  // A supported REC line moves G: odds below the base rate are good for growth-sensitive targets.
  const supported = { ...rec, supported: true };
  assert.deepEqual(conflictsFor("CD", 1, CHIPS, { rec: supported }, rows), ["Agrees: markets price firmer growth than the data (+0.2 pp)", "Agrees: recession odds 8% (base rate 15%)"]);
  // EQ_DUR: EQ's effect minus DUR's (pricing hikes hurt bonds more than equities).
  assert.deepEqual(conflictsFor("EQ_DUR", 1, CHIPS, { rec }, rows).slice(2), ["Neutral: priced path, pricing hikes (+40 bp)"]);
});

test("ordinal and expectedFalseCalls", () => {
  assert.equal(ordinal(93), "93rd");
  assert.equal(ordinal(99.66), "99.7th");
  assert.equal(ordinal(98.1), "98.1st");
  assert.equal(ordinal(11), "11th");
  assert.equal(ordinal(80), "80th");
  assert.equal(ordinal(92.04), "92nd");
  const res = runTakeaways(makeInputs({ specs: CALLS_SPECS }));
  assert.ok(Math.abs(expectedFalseCalls(res.calls, makeInputs({ specs: CALLS_SPECS }).evaluation.targets) - 3 * 0.07) < 1e-12);
  assert.equal(expectedFalseCalls([], []), 0);
});
