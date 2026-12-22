// Unit tests for lib/regime/output.ts on synthetic data only (a hand-built
// EngineBundle; no cache read, no real series; files go to a temporary
// directory). Run: node --experimental-strip-types --test lib/regime/output.test.ts

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CONFIG, CONFIG_SHA256 } from "./config.ts";
import { calIndex, engineCalendar, nanVec, TARGET_INDEX } from "./engine-types.ts";
import { CALIBRATION_METHOD, GATED_TESTS, oversizeConsequence, SYSTEM_GATE_TEST } from "./evaluate.ts";
import type { CalibrationFile, EngineBundle, EvaluationResult, OfficialMonth, PreviousOutputs, RegimeOutputs, TakeawaysResult, TargetEvaluation, Vec } from "./engine-types.ts";
import { BLOCK_IDS, COORD_BLOCK, COORD_IDS, NAME_IDS, PRICING_IDS, REGIME_AXES, TARGET_IDS } from "./ids.ts";
import { addMonths, monthDiff, monthRange } from "./months.ts";
import {
  appendLog,
  assembleHistory,
  assembleNow,
  METHOD_LOG,
  PRE_UNBLINDING_CHANGES,
  assembleRecord,
  ceilTo,
  checkAppendOnly,
  forbiddenKeys,
  heldNow,
  largestRemainder,
  logEntry,
  LOG_ABOUT,
  noLeakScan,
  outputDir,
  publishedNullSizeMeta,
  publishedOversizeRate,
  readPrevious,
  roundSig,
  roundStep,
  roundTo,
  roundToSum,
  seriesJson,
  validateAndWrite,
  validateOutputs,
  writeOutputsAtomic,
  type AssembleOptions,
} from "./output.ts";
import { NullSizeMetaSchema, REGIME_FILES } from "./schema.ts";
import type { Card, RegimeLog, RegimeLogEntry, RegimeNow, StateRow, TargetRow, WhyLine } from "./schema.ts";
import type { Month, TargetId } from "./types.ts";

const D: Month = "2027-02";
const CAL = engineCalendar(D);
const N = CAL.n;
const T = N - 1;
const H0 = calIndex(CAL, CONFIG.regimes.historyFrom);
const H_MONTHS = monthRange(CONFIG.regimes.historyFrom, D);
const GAP_MONTH: Month = "2025-10";
const GAP = calIndex(CAL, GAP_MONTH);

const vec = (f: (t: number) => number): Vec => Float64Array.from({ length: N }, (_, t) => f(t));
const vecAt = (x: number): Vec => {
  const v = nanVec(N);
  v[T] = x;
  return v;
};

/** A deterministic pseudo-random monthly series (LCG), standing in for a return series. */
function noise(seed: number): Vec {
  let s = seed >>> 0;
  return vec(() => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 2 ** 32 - 0.5) * 0.1;
  });
}

/** Memberships: smooth positive weights normalised to 1 (NaN at the given months). */
function memberships(phase: number, gaps: number[]): Vec[] {
  const raw = NAME_IDS.map((_, k) => vec((t) => 1 + 0.8 * Math.sin(t / 9 + k + phase)));
  const out = NAME_IDS.map(() => nanVec(N));
  for (let t = 0; t < N; t++) {
    if (gaps.includes(t)) continue;
    let s = 0;
    for (const r of raw) s += r[t];
    raw.forEach((r, k) => (out[k][t] = r[t] / s));
  }
  return out;
}

const FIXTURE_NOW = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "scripts", "fixtures", "regime", "calls", "regime-now.json"), "utf8")) as RegimeNow;

function line(block: WhyLine["block"], coord: WhyLine["coord"], pp: number): WhyLine {
  return { block, chip: `${block} · chip`, coord, native: `${coord} reading`, obsMonth: D, pp };
}

function card(target: TargetId, kind: "call" | "watch", tilt: number, why: WhyLine[]): Card {
  return {
    target,
    kind,
    headline: `${tilt >= 0 ? "Overweight" : "Underweight"} ${target}, next 12 months`,
    direction: tilt >= 0 ? "overweight" : "underweight",
    tiltPp12: tilt,
    normalPp12: 1.4321,
    range80: [-6.234, 4.151],
    rangeSpells: 9,
    grade: kind === "call" ? "moderate" : "watch",
    basis: "placebo 99.7th",
    status: { kind: "new", since: D },
    size: { units: kind === "call" ? 0.5 : 0, activeWeightPct: kind === "call" ? 3.6084 : 0 },
    why,
    regimeContext: [{ name: "overheating", pp: -0.3213 }],
    conflicts: ["Neutral: stress calm"],
    triggers: [{ coord: "TR", now: "trend", threshold: "turns", effect: "flip", nextRelease: "month-end" }],
    record: { spells: 14, hit: 0.7143, meanVsNormalPp: -2.37, liveMonths: 2, liveIcU: 0.01234 },
    flags: [],
  };
}

function takeaways(staleHy: boolean): TakeawaysResult {
  const durWhy = [line("trend", "TR", -0.7449), line("policy", "p_mom", -0.5137), line("inflation", "i_mom", -0.3771), line("growth", "g_mom", 0.1203)];
  const durShap = { growth: -0.0912, inflation: -0.0688, policy: -0.0401, pricing: -0.0312, valuation: -0.0444, stress: -0.0309 };
  const durTilt = durWhy.reduce((a, w) => a + w.pp, 0) + Object.values(durShap).reduce((a, b) => a + b, 0);
  const eqWhy = [line("trend", "TR", -1.2345), line("growth", "g_mom", -0.7066)];
  const eqTilt = eqWhy.reduce((a, w) => a + w.pp, 0);
  const rows: TargetRow[] = TARGET_IDS.map((id) => ({
    id,
    status: id === "HY" && staleHy ? "stale" : "ok",
    s: id === "HY" && staleHy ? 0 : 0.3456,
    tiltPp12: id === "HY" && staleHy ? 0 : 0.4444,
    normalPp12: 1.4321,
    grade: "none",
    isCall: false,
    why: [],
    shapleyPp: null,
    triggers: [],
  }));
  const dur = rows[TARGET_INDEX.DUR];
  Object.assign(dur, { s: -1.2549, tiltPp12: durTilt, grade: "moderate", isCall: true, why: durWhy, shapleyPp: durShap });
  const eq = rows[TARGET_INDEX.EQ];
  Object.assign(eq, { s: -1.2, tiltPp12: eqTilt, grade: "watch", why: eqWhy });
  const durCard = card("DUR", "call", durTilt, durWhy.slice(0, 3));
  const eqCard = card("EQ", "watch", eqTilt, eqWhy);
  const macro = (p: number) => ({ p, benchmark: 0.1149, baseRate: 0.1523, supported: false, dBrier: -0.00213, pPen: 0.00004, loro: null, sentence: "line" });
  return {
    verdict: {
      kind: "calls",
      sentence: "One asset call clears the bar this month.",
      sinceLastMonth: ["New: underweight 7-10y Treasuries"],
      operativeRungs: [1, 2, 4],
      chance: { tests: 31, rawPasses: 5, rawExpected: { mean: 1.63, lo: 0, hi: 4 }, watchExpected: { mean: 1.44, lo: 0, hi: 3 }, expectedFalseCalls: 0.0712 },
    },
    calls: [durCard],
    watch: [eqCard],
    noCall: null,
    targets: rows,
    macro: { rec: { ...macro(0.0812), loro: false }, inf: macro(0.6249) },
    pricing: PRICING_IDS.map((id) => ({
      id,
      unit: id === "policy" ? "bp" : "pp",
      now: 4.1234,
      obsMonth: D,
      marketImplied: id === "policy" ? 25.4 : 0.2345,
      dataOnly: id === "policy" ? 10.2 : 0.1,
      gap: id === "policy" ? 15.2 : 0.1345,
      flagged: false,
      badge: false,
      pPen: 0.7234,
      convergenceShare: 0.4671,
      sentence: "row",
    })),
  };
}

function targetEvaluation(id: TargetId): TargetEvaluation {
  return {
    id,
    start: "1972-01",
    h1: { icU: 0.04321, pct: 99.66, p: 0.0003, pWY: 0.00049, pPen: 0.0015, q: 0.0712 },
    h12: { icU: 0.03, pct: 93.04, p: 0.05 },
    icA: 0.0213,
    icB: 0.0312,
    decades: [
      { decade: "1970s", icU: 0.0123 },
      { decade: "1980s", icU: -0.0049 },
    ],
    lodo: true,
    loeo: true,
    spells: [{ start: "1980-01", end: "1980-09", sign: -1, meanYSign: -1, meanVsNormalPp: -2.26 }],
    callRecord: { spells: 14, hit: 0.7143, meanVsNormalPp: -2.37 },
    nullMean: 0.00012,
    placeboHist: Array.from({ length: 20 }, (_, i) => i),
    placeboRange: id === "USD" ? [0.0002, 0.0002] : [-0.08049, 0.08012],
    ctR2: 0.00512,
    cwT: 1.2345,
    realtimeVsRevised: { rt: 0.04, rev: 0.05, flag: false },
    spliceSensitive: id === "EQ",
    ...(id === "EQ" ? { episodes: { spells: 9, hits: 6, hitRate: 6 / 9, loeoPass: true, lodoPass: false, pass: false } } : {}),
    ...(id === "HY" ? { episodes: { spells: 0, hits: 0, hitRate: null, loeoPass: false, lodoPass: false, pass: false } } : {}),
    flags: { nullOffCentre: false, revisionDependent: false, spliceSensitive: false, novelty: false },
    grade: id === "DUR" ? "moderate" : "none",
    gradeUncapped: "none",
    gates: [],
    isCall: id === "DUR",
    isWatch: id === "EQ",
    live: { months: 2, icU: 0.01234, callOutcomes: [{ month: "2026-12", hit: true, vsNormalPp: -1.6 }] },
  };
}

function evaluation(): EvaluationResult {
  const fam = (id: string, stat: number) => ({ id, stat, pct: 38.47, p: 0.4, pPen: 0.6234, pHolm: 1, nullMean: 0 });
  return {
    calibration: { ok: true, reason: null, oversize: { rungs: [{ rung: 3, rejection5: 0.0812 }], targets: [] } },
    systemGate: true,
    operative: [1, 2, 4],
    ladder: ([1, 2, 3, 4] as const).map((rung) => ({ rung, window: ["1972-01", "2026-10"], icU: 0.0543, pct: 99.61, pPen: 0.0104, pHolm: 0.0399, icA: 0.06, icB: 0.035, pctB: 88.04, pass: rung !== 3, nullMean: -0.0011, p: 0.002, oversize: rung === 3 })),
    targets: TARGET_IDS.map(targetEvaluation),
    observed: {} as EvaluationResult["observed"],
    scoreKind: "call-strength",
    scores: TARGET_IDS.map((id, k) => (id === "HY" ? vec((t) => (t === T ? NaN : Math.sin(t / 11 + k))) : vec((t) => 1.5 * Math.sin(t / 11 + k)))),
    systemDemoted: false,
    demotions: [{ target: "CM", reason: "live call outcomes have the wrong sign" }],
    status: TARGET_IDS.map((id) => Array.from({ length: N }, (_, t) => (id === "DUR" && t > T - 3 ? "C" : "") as "C" | "W" | "")),
    noCallShare: 0.58,
    macro: { rec: { ...fam("macro:rec", -0.002), supported: false, loroOk: false }, inf: { ...fam("macro:inf", 0.001), supported: false, loroOk: null } } as EvaluationResult["macro"],
    pricing: Object.fromEntries(PRICING_IDS.map((id) => [id, { ...fam(`pricing:${id}`, 0.01834), badge: false }])) as EvaluationResult["pricing"],
    chance: { tests: 31, rawPasses: 5, rawExpected: [1.63, 0, 4], watch: 1, watchExpected: [1.44, 0, 3], calls: 1, callsExpected: [0.52, 0, 2], watchOnMain: true, gateOpenRate: 0.03711 },
    power: [{ test: "ladder:r1", rho: 0.02, power: 0.1149 }],
    mde: { "ladder:r1": 0.0812, "h1:EQ": null },
    oldRule: { nominal: 0.0124, placebo: 0.03149 },
    draws: [
      { window: ["1972-01", "2026-10"], n: 539, family: "main" },
      { window: ["1977-01", "2023-11"], n: 888, family: "macro" },
      ...PRICING_IDS.map((id) => ({ window: ["1972-01", "2026-04"] as [Month, Month], n: 1056, family: `pricing:${id}` as const })),
    ],
  } as EvaluationResult;
}

const calibrationFile: CalibrationFile = {
  configSha256: CONFIG_SHA256,
  codeRev: "abc1234",
  createdAt: "2026-12-01T00:00:00Z",
  datasets: 200,
  drawStride: 4,
  seconds: 60,
  method: CALIBRATION_METHOD,
  tests: [
    { test: "ladder:r1", rejection5: 0.04123, n: 200, gated: true },
    { test: "h12:EQ", rejection5: 0.05, n: 200, gated: false },
  ],
  familyWise: [],
  pass: true,
  undersize: [],
};

function logEntryAt(month: Month, sEq: number): RegimeLogEntry {
  const names = Object.fromEntries(NAME_IDS.map((id, k) => [id, k === 0 ? 0.3 : 0.1])) as RegimeLogEntry["names"];
  return {
    decisionMonth: month,
    loggedAt: "2027-01-05T06:00:00.000Z",
    configSha256: CONFIG_SHA256,
    operativeRungs: [1, 2, 4],
    names,
    calls: [{ target: "DUR", dir: -1, grade: "moderate", tiltPp12: -1.8 }],
    watch: ["EQ"],
    s: Object.fromEntries(TARGET_IDS.map((id) => [id, id === "EQ" ? sEq : 0.2])) as RegimeLogEntry["s"],
    rec: 0.07,
    inf: 0.61,
  };
}

const PREVIOUS_LOG: RegimeLog = { about: LOG_ABOUT, entries: [logEntryAt("2026-12", -1.3), logEntryAt("2027-01", -1.1)] };

function official(held = false): OfficialMonth {
  return {
    candidate: D,
    decisionMonth: D,
    held,
    health: { stale: [{ id: "VWEHX", expected: D, last: null, core: false, affects: ["HY"] }] } as unknown as OfficialMonth["health"],
    previous: "2027-01",
  };
}

function bundle(mode: "real" | "blind" = "blind", previous: Partial<PreviousOutputs> = {}): EngineBundle {
  const realtime = memberships(0, [GAP]);
  const axisP = REGIME_AXES.map((a) => vec((t) => (t === GAP && (a === "i_lvl" || a === "i_mom") ? NaN : 0.5)));
  const nowNames = NAME_IDS.map((id, k) => ({ id, label: id, p: realtime[k][T] }));
  const modal = nowNames.reduce((a, b) => (b.p > a.p ? b : a)).id;
  const { analogs: _a, novelty: _n, forward12: _f, ...regimeNow } = structuredClone(FIXTURE_NOW.regime);
  const regimeNowFull = { ...regimeNow, names: nowNames, modal, altFrame: { modal, p: 0.3812 }, inflationDir: { p: 0.6789, word: "rising" as const } };
  const unit = (id: string) => (id === "policy" ? "bp" : "pp");
  return {
    ctx: { mode, D, cal: CAL, runDate: "2027-03-02" },
    official: official(),
    inputsSha256: "a".repeat(64),
    codeRev: "abc1234",
    generatedAt: "2027-03-02T06:00:00.000Z",
    marketsAsOf: "2027-02-26",
    unblindedAt: mode === "real" ? "2027-01-05" : "blind run",
    panel: { cal: CAL, z: Object.fromEntries(COORD_IDS.map((id, j) => [id, vec((t) => 1.2 * Math.sin(t / 17 + j))])) } as unknown as EngineBundle["panel"],
    panelLatest: {} as EngineBundle["panelLatest"],
    returns: {} as EngineBundle["returns"],
    derived: {} as EngineBundle["derived"],
    splices: [
      { id: "EQ_SPY", target: "EQ", academic: "French Mkt − RF", tail: "SPY − cash", overlap: ["1993-02", "2026-10"], corr: 0.99512, minCorr: 0.95, teAnnPct: 0.8123, pass: true, n: 405 },
      { id: "IG_LQD", target: "IG", academic: "Goyal corpr − ltr", tail: "LQD − 8.5y par bond", overlap: ["2002-08", "2025-12"], corr: 0.5996, minCorr: 0.6, teAnnPct: 2.4, pass: false, n: 280 },
      { id: "EQ_SPY", target: "EQ", academic: "dup", tail: "dup", overlap: ["1993-02", "2026-10"], corr: 0.9, minCorr: 0.95, teAnnPct: 1, pass: false, n: 1 },
      { id: "cash", target: null, academic: "French RF", tail: "DGS1MO", overlap: ["2001-08", "2026-10"], corr: 0.98, minCorr: 0.95, teAnnPct: 0.1, pass: true, n: 300 },
    ],
    dataDepth: [{ input: "Industrial production (ALFRED)", first: "1919-01", lag: "D−1", vintage: "alfred" }],
    regimes: {
      model: {} as EngineBundle["regimes"]["model"],
      realtime: { names: realtime, axisP, flagged: new Uint8Array(N) },
      hindsight: { names: memberships(1, []), axisP: REGIME_AXES.map(() => vec(() => 0.5)), flagged: new Uint8Array(N) },
      published: realtime,
      calibration: [{ axis: "g_lvl", slope: 0.8512, bins: [{ p: 0.1023, freq: 0.0612, n: 79 }] }],
      now: regimeNowFull,
    },
    analog: {
      weights: {} as EngineBundle["analog"]["weights"],
      novelty: { stat: nanVec(N), pct: vecAt(61.97), unusual: new Uint8Array(N) },
      kish: 143.6,
      spells80: 9,
      spells: [{ start: "1965-03", end: "1966-08", share: 0.1412, regime: "overheating", outcomes: [{ target: "EQ", pp12: -3.61 }] }],
      forward12: [0.301, 0.169, 0.24, 0.081, 0.059, 0.05, 0.06, 0.04],
    },
    pricing: {
      prepared: Object.fromEntries(PRICING_IDS.map((id) => [id, { unit: unit(id), window: [N - 41, N - 1], level: vecAt(4.1) }])),
      runs: Object.fromEntries(
        PRICING_IDS.map((id) => [
          id,
          {
            oosRmse: vecAt(0.4234),
            convergenceShare: 0.5812,
            convergenceN: 31,
            convergenceHits: 18,
            augmented: vecAt(0.35),
            dataOnly: vecAt(0.1),
            marketImplied: vecAt(id === "policy" ? 0.4 : 0.35),
            gap: vec((t) => (t === N - 1 ? 0.25 : t === N - 2 ? NaN : 0.3 * Math.sin(t / 3))),
          },
        ]),
      ),
    } as unknown as EngineBundle["pricing"],
    macro: {
      prepared: {} as EngineBundle["macro"]["prepared"],
      runs: {
        rec: { dBrier: -0.00213, brierBench: 0.1, brierCombo: 0.1, n: 500, pAnalog: vec((t) => 0.1 + 0.05 * Math.sin(t / 13)), pBench: vec((t) => 0.12 + 0.05 * Math.cos(t / 13)), pCombo: null, baseRate: null },
        inf: { dBrier: 0.0011, brierBench: 0.2, brierCombo: 0.2, n: 500, pAnalog: vec((t) => 0.5 + 0.2 * Math.sin(t / 7)), pBench: null, pCombo: null, baseRate: null },
      },
      loro: [{ left: "1980-01", dBrier: 0.00123 }],
      reliability: { rec: [{ bin: "0–10%", p: 0.0512, freq: 0.0312, n: 32 }], inf: [] },
      nber: [
        ["1960-04", "1961-02"],
        ["1969-12", "1970-11"],
        ["2020-02", "2020-04"],
      ],
    },
    evaluation: evaluation(),
    takeaways: takeaways(true),
    calibration: calibrationFile,
    previous: { now: null, history: null, record: null, log: PREVIOUS_LOG, ...previous },
  };
}

/** Test replacements for the state rows (state.ts) and the pricing paths (pricing.ts); the paths are longer than the history to exercise the alignment. */
const OPTS = (warnings: string[] = []): AssembleOptions => ({
  warnings,
  deps: {
    stateRows: (): StateRow[] => COORD_IDS.map((id) => ({ id, block: COORD_BLOCK[id], z: 0.3456, pct: 64.04, d1: 0.6412, d3: -1.0349, native: "reading", obsMonth: D, frame: "trailing120" })),
    pricingHistory: (_r, id) => {
      const n = H_MONTHS.length + 5;
      const x = (i: number) => (i % 50 === 0 ? null : (id === "policy" ? 30 : 0.3) * Math.sin(i / 5) + 0.0049);
      return { marketImplied: Array.from({ length: n }, (_, i) => x(i)), dataOnly: Array.from({ length: n }, (_, i) => x(i + 1)), actual: Array.from({ length: n }, (_, i) => x(i + 2)), flagged: Array.from({ length: n }, (_, i) => i % 7 === 0) };
    },
  },
});

function assembleAll(b: EngineBundle, warnings: string[] = []): RegimeOutputs {
  return { now: assembleNow(b, OPTS(warnings)), history: assembleHistory(b, OPTS(warnings)), record: assembleRecord(b), log: appendLog(b.previous.log, logEntry(b), b.official) };
}

const REFERENCES = TARGET_IDS.slice(0, 3).map((id, k) => ({ id: `r:${id}`, start: CAL.start, values: noise(k + 1) }));

const TMP = mkdtempSync(join(tmpdir(), "regime-output-test-"));
after(() => rmSync(TMP, { recursive: true, force: true }));

const firstIssues = (errors: string[]) => errors.slice(0, 8).join("\n");

// ---------------------------------------------------------------- round trip

test("zod round trip of the assembled synthetic outputs (and through JSON)", () => {
  const warnings: string[] = [];
  const b = bundle();
  const outs = assembleAll(b, warnings);
  const v = validateOutputs(outs, b.previous, REFERENCES);
  assert.equal(v.ok, true, firstIssues(v.errors));
  const json = JSON.parse(JSON.stringify(outs)) as RegimeOutputs;
  assert.deepEqual(json, outs, "nothing is lost or changed by JSON (no NaN, no undefined)");
  for (const key of ["now", "history", "record", "log"] as const) assert.equal(REGIME_FILES[key].schema.safeParse(json[key]).success, true, key);
  // The card and its row agree after rounding, and why + Σ shapley sums to the rounded tilt.
  const dur = outs.now.targets[TARGET_INDEX.DUR];
  assert.equal(dur.tiltPp12, -1.8);
  assert.equal(outs.now.calls[0].tiltPp12, dur.tiltPp12);
  const sum = dur.why.reduce((a, w) => a + w.pp, 0) + BLOCK_IDS.reduce((a, k) => a + (dur.shapleyPp as Record<string, number>)[k], 0);
  assert.ok(Math.abs(sum - dur.tiltPp12) < 1e-9, `${sum}`);
  assert.deepEqual(
    outs.now.calls[0].why.map((w) => w.pp),
    dur.why.slice(0, 3).map((w) => w.pp),
  );
  // Meta and macro.
  assert.equal(outs.now.meta.marketsAsOf, "2027-02-26");
  assert.equal(outs.now.meta.nextOfficialUpdate, "2027-04-01");
  assert.deepEqual(outs.now.meta.staleInputs, [{ id: "VWEHX", expected: D, last: "" }]);
  assert.equal(outs.now.meta.statisticsExamined, CONFIG.statisticsExamined.total);
  assert.equal(outs.now.macro.inf.pPen, 0.001, "a positive p is never published as 0");
  assert.equal(outs.now.watchOnMain, true);
  // History: carried month warned; live months copied from the log.
  assert.ok(warnings.some((w) => w.includes("history.names") && w.includes(GAP_MONTH) && w.includes("i_lvl")), warnings.join("\n"));
});

test("assembleHistory: months, carry-forward of an undefined month, live months from the log, pricing alignment", () => {
  const warnings: string[] = [];
  const b = bundle();
  const h = assembleHistory(b, OPTS(warnings));
  assert.equal(h.months[0], CONFIG.regimes.historyFrom);
  assert.equal(h.months[h.months.length - 1], D);
  const i = h.months.indexOf(GAP_MONTH);
  for (const id of NAME_IDS) assert.equal(h.names[id][i], h.names[id][i - 1], `${id} carried`);
  assert.equal(warnings.length, 1);
  const j = h.months.indexOf("2027-01");
  assert.equal(h.scores.EQ[j], -1.1);
  assert.equal(h.status.DUR[j], "C");
  assert.equal(h.status.EQ[j], "W");
  assert.equal(h.status.CM[j], "");
  assert.equal(h.names.overheating[j], 0.3);
  assert.equal(h.rec[j], 0.07);
  assert.equal(h.inf[j], 0.61);
  assert.equal(h.scores.EQ[h.months.indexOf("2026-11")], roundTo(1.5 * Math.sin((H0 + monthDiff(CONFIG.regimes.historyFrom, "2026-11")) / 11), 1));
  for (const id of PRICING_IDS) for (const f of ["marketImplied", "dataOnly", "actual", "flagged"] as const) assert.equal(h.pricing[id][f].length, h.months.length);
  assert.ok(h.pricing.policy.marketImplied.every((x) => x === null || Number.isInteger(x)));
  assert.deepEqual(h.nber, [
    ["1969-12", "1970-11"],
    ["2020-02", "2020-04"],
  ]);
  for (let t = 0; t < h.months.length; t++) {
    const s = NAME_IDS.reduce((a, id) => a + h.names[id][t], 0);
    assert.ok(Math.abs(s - 1) < 1e-9, `${h.months[t]} sums to ${s}`);
  }
});

test("assembleHistory: an undefined first month cannot be carried and fails validation", () => {
  const warnings: string[] = [];
  const b = bundle();
  for (const v of b.regimes.hindsight.names) v[H0] = NaN;
  const outs = { ...assembleAll(b, warnings), history: assembleHistory(b, OPTS(warnings)) };
  assert.ok(warnings.some((w) => w.includes("namesHindsight") && w.includes("first history month")));
  assert.equal(validateOutputs(outs, b.previous, REFERENCES).ok, false);
});

// ---------------------------------------------------------------- record and log

test("assembleRecord: strict rows, statisticsExamined, splices, blind unblindedAt, variant log", () => {
  const blind = assembleRecord(bundle("blind"));
  assert.equal(blind.meta.unblindedAt, "blind run");
  assert.doesNotMatch(blind.meta.unblindedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(assembleRecord(bundle("real")).meta.unblindedAt, "2027-01-05");
  for (const l of blind.ladder) assert.ok(!("p" in l));
  // amendment A9: every ladder row says whether its rung is oversize (rung 3 here; it cannot pass)
  assert.deepEqual(
    blind.ladder.map((l) => [l.oversize, l.pass]),
    [
      [false, true],
      [false, true],
      [true, false],
      [false, true],
    ],
  );
  for (const s of blind.splices) assert.ok(!("n" in s));
  assert.deepEqual(
    blind.splices.map((s) => s.id),
    ["EQ_SPY", "IG_LQD", "cash"],
  );
  const ig = blind.splices[1];
  assert.equal(ig.pass, false);
  assert.ok(ig.corr < ig.minCorr, `${ig.corr} stays below minCorr after rounding`);
  for (const s of blind.splices) assert.equal(s.pass, s.corr >= s.minCorr);
  const se = CONFIG.statisticsExamined;
  assert.deepEqual(blind.statisticsExamined, { oldPage: se.oldPage.total, pilots: se.pilots.total, v1: se.v1, total: se.total });
  assert.equal(blind.targets[TARGET_INDEX.EQ].splice?.tail, "SPY − cash");
  assert.equal(blind.targets[TARGET_INDEX.EQ].splice?.sensitive, true);
  assert.equal(blind.targets[TARGET_INDEX.DUR].splice, null);
  assert.equal(blind.targets[TARGET_INDEX.INTL].splice, null, "no checked live-tail splice row");
  const usd = blind.targets[TARGET_INDEX.USD].placeboRange;
  assert.ok(usd[0] < usd[1]);
  assert.deepEqual(blind.targets[0].placeboRange, [-0.081, 0.081]);
  assert.deepEqual(blind.nullSize, [{ test: "ladder:r1", rejection5: 0.041 }]);
  // nullSize comes from a calibration file of this config and method only (A8)
  assert.deepEqual(assembleRecord({ ...bundle("blind"), calibration: { ...calibrationFile, method: "forced-operative-v2" } }).nullSize, []);
  assert.deepEqual(assembleRecord({ ...bundle("blind"), calibration: null }).nullSize, []);
  // episodes: published where the evaluation carries them (hitRate to R.probability dp, null with no spell)
  assert.deepEqual(blind.targets[TARGET_INDEX.EQ].episodes, { spells: 9, hits: 6, hitRate: roundTo(6 / 9, CONFIG.output.rounding.probability), loeoPass: true, lodoPass: false, pass: false });
  assert.equal(blind.targets[TARGET_INDEX.HY].episodes?.hitRate, null);
  assert.ok(!("episodes" in blind.targets[TARGET_INDEX.DUR]));
  // gapPctile at D (last month, |gap| 0.25) among the window's earlier finite months (the NaN month is skipped)
  for (const p of blind.pricing) {
    assert.equal(p.gapPctileN, 39);
    assert.ok(p.gapPctile !== null && p.gapPctile !== undefined && p.gapPctile >= 0 && p.gapPctile <= 100);
    assert.equal(p.gapPctile, roundTo(p.gapPctile, 1));
    // convergenceHits beside convergenceN: an exact "X of N"
    assert.deepEqual([p.convergenceN, p.convergenceHits], [31, 18]);
  }
  // a readout that is not available at D has no gap percentile, in the record as in regime-now (pricing.gapPctileAt)
  {
    const b = bundle("blind");
    const prep = b.pricing.prepared.growth as unknown as { level: Float64Array };
    prep.level = vec((t) => (t === T ? NaN : 4.1));
    const p = assembleRecord(b).pricing[0];
    assert.deepEqual([p.gapPctile, p.gapPctileN], [null, 39]);
  }
  // meta.draws: window, count and family id per placebo family (main forward only since A8; macro and pricing both directions)
  assert.deepEqual(
    blind.meta.draws.map((d) => [d.family, d.n]),
    [["main", 539], ["macro", 888], ["pricing:growth", 1056], ["pricing:inflation", 1056], ["pricing:policy", 1056]],
  );
  // nullSizeMeta: what the calibration behind nullSize was; null with no file of this config and method
  assert.deepEqual(blind.nullSizeMeta, {
    datasets: 200,
    method: CALIBRATION_METHOD,
    drawStride: 4,
    directions: [],
    pass: true,
    accepted: false,
    createdAt: "2026-12-01T00:00:00Z",
    systemGate: null,
    familyWise: [],
    oversize: [],
    runRule: null,
    byTargetSet: [],
  });
  const full = {
    ...calibrationFile,
    datasets: CONFIG.evaluation.calibration.minDatasets,
    drawStride: CONFIG.evaluation.calibration.drawStride,
    directions: [...CONFIG.evaluation.calibration.directions],
    // h1:AU just above the limit (187/2493 = 0.075010…): 4 dp would publish 0.0750, equal to the limit (A9 review, A9-TEXT-1)
    tests: GATED_TESTS.map((test) => ({ test, rejection5: test === "h1:CM" ? 0.08123 : test === "ladder:r2" ? 0.0751 : test === "h1:AU" ? 187 / 2493 : 0.04123, n: 900, gated: true })),
    familyWise: [
      { family: SYSTEM_GATE_TEST, rejection5: 0.03456, calibrated: true, designLevel: 0.01, n: 500 },
      { family: "h1:moderate-bar", rejection5: 0.04321, calibrated: true, designLevel: 0.02, n: 2500 },
      { family: "ladder:holm", rejection5: 0.05 },
      { family: "ladder:p-floor", rejection5: 0.00912, calibrated: true, designLevel: 1 / 540, n: 2000, se: 0.00213 },
      { family: "h1:p-floor", rejection5: 0.01234, calibrated: true, designLevel: 1 / 540, n: 27500, se: 0.00087 },
    ],
    // a stored list that lies (A9): the published list is recomputed from the test rows
    oversize: [{ test: "h1:EQ" as const, rejection5: 0.2, consequence: "made up" }],
    runRule: CONFIG.evaluation.calibration.runRule,
    // A9 review (A9-STAT-3): per (target, forced set) rows, reported; a pair with n = 0 is not published
    byTargetSet: [
      { target: "EQ" as const, set: "2", rejection5: 63 / 540, n: 540, se: 0.013812 },
      { target: "EQ" as const, set: "1+2+3+4", rejection5: 0.05, n: 540 },
      { target: "CM" as const, set: "3", rejection5: 0, n: 0, se: 0 },
    ],
  };
  assert.deepEqual(assembleRecord({ ...bundle("blind"), calibration: full }).nullSizeMeta, {
    datasets: CONFIG.evaluation.calibration.minDatasets,
    method: CALIBRATION_METHOD,
    drawStride: CONFIG.evaluation.calibration.drawStride,
    directions: [...CONFIG.evaluation.calibration.directions],
    pass: true,
    accepted: true,
    createdAt: "2026-12-01T00:00:00Z",
    systemGate: { rejection5: 0.035, calibrated: true },
    // every family-wise row beside its design level (A8-STAT-2), rates 3 dp, design levels 6 significant digits (so 1/540 reads
    // back as 539 draws; INT-A9-5), se 4 dp; null where the file states none; the p-floor rows (A9) against the floor 1/(1 + draws)
    familyWise: [
      { family: SYSTEM_GATE_TEST, rejection5: 0.035, designLevel: 0.01, n: 500, se: null },
      { family: "h1:moderate-bar", rejection5: 0.043, designLevel: 0.02, n: 2500, se: null },
      { family: "ladder:holm", rejection5: 0.05, designLevel: null, n: null, se: null },
      { family: "ladder:p-floor", rejection5: 0.009, designLevel: 0.00185185, n: 2000, se: 0.0021 },
      { family: "h1:p-floor", rejection5: 0.012, designLevel: 0.00185185, n: 27500, se: 0.0009 },
    ],
    // A9: recomputed from the test rows against maxRejection (the stored list is ignored), rounded UP at 5 dp so a rate above the
    // limit stays above it (A9-TEXT-1: 0.075010 → 0.07501, not 0.0750), with the consequence
    oversize: [
      { test: "ladder:r2", rejection5: 0.0751, consequence: oversizeConsequence("ladder:r2") },
      { test: "h1:CM", rejection5: 0.08123, consequence: oversizeConsequence("h1:CM") },
      { test: "h1:AU", rejection5: 0.07501, consequence: oversizeConsequence("h1:AU") },
    ],
    runRule: CONFIG.evaluation.calibration.runRule,
    byTargetSet: [
      { target: "EQ", set: "2", rejection5: 0.1167, n: 540, se: 0.0138 },
      { target: "EQ", set: "1+2+3+4", rejection5: 0.05, n: 540, se: null },
    ],
  });
  // A9 review (INT-A9-5): the published p-floor design level reads back as the calibration's draw count
  const floorLevel = publishedNullSizeMeta(full)!.familyWise!.find((f) => f.family === "ladder:p-floor")!.designLevel!;
  assert.equal(Math.round(1 / floorLevel) - 1, 539);
  // ceilTo and roundSig (A9 review)
  assert.deepEqual([ceilTo(0.0812, 5), ceilTo(187 / 2493, 5), ceilTo(0.0750000001, 5), ceilTo(0.075, 5), ceilTo(0.0754, 4)], [0.0812, 0.07502, 0.07501, 0.075, 0.0754]);
  assert.deepEqual([publishedOversizeRate(187 / 2493), publishedOversizeRate(0.075004), publishedOversizeRate(0.08123), publishedOversizeRate(49 / 650)], [0.07501, 0.07501, 0.08123, 0.07538]);
  assert.deepEqual([roundSig(1 / 540, 6), roundSig(0.05, 6), roundSig(0, 6)], [0.00185185, 0.05, 0]);
  assert.ok(NullSizeMetaSchema.safeParse(assembleRecord({ ...bundle("blind"), calibration: full }).nullSizeMeta).success);
  // the chance meter's gate frequency (draws whose own re-selection opens the gate), 3 dp (A8-CONF-4)
  assert.equal(blind.chance.gateOpenRate, 0.037);
  assert.equal(assembleRecord({ ...bundle("blind"), calibration: { ...calibrationFile, method: "forced-operative-v2" } }).nullSizeMeta, null);
  assert.equal(assembleRecord({ ...bundle("blind"), calibration: null }).nullSizeMeta, null);
  // The variant log: the dated method history (1.0.0, the 1.1.0 and 1.2.0 amendments, kSpec 5), then this run's demotions.
  assert.deepEqual(
    blind.variantLog.map((v) => v.change),
    [...METHOD_LOG.map((e) => e.change), "demotion: CM: live call outcomes have the wrong sign"],
  );
  assert.deepEqual(PRE_UNBLINDING_CHANGES, METHOD_LOG.slice(1).map((e) => e.change));
  assert.equal(blind.variantLog[0].version, "1.0.0");
  assert.equal(blind.variantLog[0].date, "2026-12-21", "the freeze date, not the run date");
  assert.equal(METHOD_LOG[METHOD_LOG.length - 1].version, CONFIG.version, "the log reaches the config's version");
  for (const v of blind.variantLog) assert.equal(v.kSpec, 5);
  const cm = blind.variantLog[blind.variantLog.length - 1];
  assert.deepEqual([cm.version, cm.date], [CONFIG.version, "2027-03-02"], "a demotion is dated by its run");
  for (const tag of ["(F1)", "(LA-1)", "(CONF-1, R1)", "(CONF-3)", "forward only", "every second forward shift", "data/regime-calibration.json", "false-opening rate", "September 2027", "overstates the evidence", "chance meter's expected calls"]) {
    assert.ok(blind.variantLog.some((v) => v.change.includes(tag)), tag);
  }
  // A8 is version 1.1.0 with kSpec unchanged at 5, and confirms the F1, LA-1, CONF-1 and CONF-3 readings
  const v11 = blind.variantLog.filter((v) => v.version === "1.1.0");
  assert.ok(v11.length >= 4);
  assert.ok(v11.every((v) => v.kSpec === 5));
  assert.ok(v11.some((v) => v.change.includes("stays 5")));
  assert.ok(v11.some((v) => ["(F1)", "(LA-1)", "(CONF-1)", "(CONF-3)"].every((tag) => v.change.includes(tag))));
  // A9 is version 1.2.0, decided before the full calibration run: scoped failures, the run rule and the lead's confirmations
  const v12 = blind.variantLog.filter((v) => v.version === "1.2.0" && !v.change.startsWith("demotion:"));
  assert.ok(v12.length >= 5);
  // every entry is dated in New York time, as the engine's run dates: the A9-review decisions (A9-STAT-1/2/3) were made the same
  // evening as A9, before the full calibration run and the unblinded run, so no entry can postdate meta.unblindedAt
  assert.ok(v12.every((v) => v.kSpec === 5 && v.date === "2026-12-21"));
  assert.ok(v12.some((v) => v.change.includes("cannot help any other test pass") && v.change.includes("p = 1")));
  for (const tag of ["(amendment A9", "the run rule", "(A8-STAT-1)", "(A8-STAT-2)", "(A8-CONF-4)", "stays 5", '"calibration oversize"', "never a call", "cannot pass", "1 in 540", "re-run"]) {
    assert.ok(
      v12.some((v) => v.change.includes(tag)),
      tag,
    );
  }
  // the 1.2.0 entries follow the 1.1.0 ones (the log is in version order)
  assert.deepEqual(
    METHOD_LOG.map((e) => e.version),
    [...METHOD_LOG.map((e) => e.version)].sort(),
  );
  for (const v of blind.variantLog) assert.doesNotMatch(v.change, /\.cache\/regime\/calibration/);
  // A blind predecessor's log is rebuilt, not carried; a real predecessor's is carried and extended, never repeated.
  const again = assembleRecord({ ...bundle("blind"), previous: { now: null, history: null, record: blind, log: null } });
  assert.equal(again.variantLog.length, 1 + METHOD_LOG.length);
  const real = assembleRecord(bundle("real"));
  const stale = { ...real, variantLog: [{ version: "1.0.0", date: "2026-12-21", change: "an older note", kSpec: 5 }, ...real.variantLog.slice(0, 2)] };
  const carried = assembleRecord({ ...bundle("real"), previous: { now: null, history: null, record: stale, log: null } });
  assert.equal(carried.variantLog[0].change, "an older note");
  assert.equal(carried.variantLog.length, 1 + METHOD_LOG.length + 1);
  assert.equal(blind.targets[0].h1.pWY, 0.001);
  assert.equal(blind.targets[0].h1.pct, 99.7);
});

test("logEntry never writes NaN; appendLog appends once per official live month", () => {
  const b = bundle();
  const e = logEntry(b);
  assert.equal(e.s.HY, 0, "stale target with no score is logged as 0");
  for (const id of TARGET_IDS) assert.ok(Number.isFinite(e.s[id]));
  assert.equal(e.s.DUR, -1.3);
  assert.deepEqual(e.calls, [{ target: "DUR", dir: -1, grade: "moderate", tiltPp12: -1.8 }]);
  assert.deepEqual(e.watch, ["EQ"]);
  assert.ok(Math.abs(NAME_IDS.reduce((a, id) => a + e.names[id], 0) - 1) < 1e-9);
  assert.equal(e.rec, 0.08);

  const prevCopy = structuredClone(PREVIOUS_LOG);
  const next = appendLog(PREVIOUS_LOG, e, official());
  assert.equal(next.entries.length, 3);
  assert.deepEqual(PREVIOUS_LOG, prevCopy, "the previous log is not mutated");
  assert.equal(appendLog(next, e, official()).entries.length, 3, "no second entry for D");
  assert.equal(appendLog(PREVIOUS_LOG, e, official(true)).entries.length, 2, "held month");
  const early = { ...e, decisionMonth: "2026-11" };
  assert.deepEqual(appendLog(null, early, { ...official(), decisionMonth: "2026-11" }), { about: LOG_ABOUT, entries: [] }, "before live.start");
});

test("append-only: changing or dropping a past entry throws and fails validation", () => {
  const changed = structuredClone(PREVIOUS_LOG);
  changed.entries[0].s.EQ = 0.5;
  assert.throws(() => checkAppendOnly(PREVIOUS_LOG, changed), /past entry 0 \(2026-12\) changed/);
  assert.throws(() => checkAppendOnly(PREVIOUS_LOG, { about: LOG_ABOUT, entries: [PREVIOUS_LOG.entries[0]] }), /removed/);
  assert.doesNotThrow(() => checkAppendOnly(PREVIOUS_LOG, { about: LOG_ABOUT, entries: [...PREVIOUS_LOG.entries, logEntryAt(D, 0)] }));
  assert.doesNotThrow(() => checkAppendOnly(null, changed));
  const b = bundle();
  const outs = { ...assembleAll(b), log: changed };
  const v = validateOutputs(outs, b.previous, REFERENCES);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((x) => x.includes("append-only")));
});

test("heldNow changes only meta", () => {
  const b = bundle();
  const now = assembleNow(b, OPTS());
  const held = heldNow(now, official(true), { generatedAt: "2027-03-03T06:00:00.000Z", nextOfficialUpdate: "2027-04-01" });
  const { meta: m1, ...rest1 } = now;
  const { meta: m2, ...rest2 } = held;
  assert.deepEqual(rest2, rest1);
  assert.equal(m2.officialHeld, true);
  assert.equal(m2.generatedAt, "2027-03-03T06:00:00.000Z");
  assert.equal(m2.decisionMonth, m1.decisionMonth);
  assert.equal(now.meta.officialHeld, false, "the previous object is not mutated");
  assert.equal(REGIME_FILES.now.schema.safeParse(held).success, true);
  // R10: an explicit stale list (the inputs could not be read at all).
  const unreadable = heldNow(now, [{ id: "fred/GS10 (cache file unreadable)", expected: "2027-03", last: "" }], { generatedAt: "2027-03-03T06:00:00.000Z", nextOfficialUpdate: "2027-03-04" });
  assert.deepEqual(unreadable.meta.staleInputs, [{ id: "fred/GS10 (cache file unreadable)", expected: "2027-03", last: "" }]);
  assert.equal(unreadable.meta.officialHeld, true);
  assert.equal(REGIME_FILES.now.schema.safeParse(unreadable).success, true);
});

test("a first run that stepped back says so in regime-now.json (R8): held, the candidate's stale inputs, next update the next day", () => {
  const b = bundle();
  const plain = assembleNow(b, OPTS());
  assert.equal(plain.meta.officialHeld, false);
  assert.equal(plain.meta.nextOfficialUpdate, "2027-04-01");
  assert.deepEqual(plain.meta.staleInputs, [{ id: "VWEHX", expected: D, last: "" }]);
  const candidateHealth = { D: addMonths(D, 1), official: false, stale: [{ id: "CPIAUCNS", expected: D, last: addMonths(D, -1), core: true, affects: ["i_lvl"] }] } as unknown as OfficialMonth["health"];
  const stepped = assembleNow({ ...b, official: { ...official(), previous: null, candidate: addMonths(D, 1), candidateHealth } }, OPTS());
  assert.equal(stepped.meta.decisionMonth, D, "the stepped-back month is written in full");
  assert.equal(stepped.meta.officialHeld, true);
  assert.deepEqual(stepped.meta.staleInputs, [{ id: "CPIAUCNS", expected: D, last: addMonths(D, -1) }]);
  assert.equal(stepped.meta.nextOfficialUpdate, "2027-03-03", "the day after the run date, not a date in the past");
  assert.equal(REGIME_FILES.now.schema.safeParse(stepped).success, true);
  // The log still gets the stepped-back month's entry (it is official).
  assert.equal(appendLog(PREVIOUS_LOG, logEntry(b), { ...official(), previous: null, candidateHealth }).entries.length, 3);
});

// ---------------------------------------------------------------- guards

test("forbidden keys and the no-leak scan catch planted raw series", () => {
  const b = bundle();
  const outs = assembleAll(b);
  assert.deepEqual(forbiddenKeys(outs), []);
  const tainted = structuredClone(outs) as RegimeOutputs & { now: { regime: Record<string, unknown> } };
  tainted.now.regime.prices = [1, 2];
  (tainted.record.targets[3] as unknown as Record<string, unknown>).returns = null;
  assert.deepEqual(forbiddenKeys(tainted), ["now.regime.prices", "record.targets.3.returns"]);
  assert.equal(validateOutputs(tainted, b.previous, REFERENCES).ok, false);

  assert.deepEqual(noLeakScan(outs, REFERENCES), { pass: true, offenders: [] });
  const ref = REFERENCES[0];
  const leaky = structuredClone(outs);
  // A rounded, rescaled copy of the monthly series as a history array.
  leaky.history.scores.CM = leaky.history.months.map((m) => roundTo(100 * ref.values[monthDiff(ref.start, m)], 1));
  // Its trailing 12-month sums as another history array.
  leaky.history.coords.g_lvl = leaky.history.months.map((m) => {
    const t = monthDiff(ref.start, m);
    let s = 0;
    for (let k = 0; k < 12; k++) s += ref.values[t - k];
    return roundTo(s, 2);
  });
  // Realised next-12-month outcomes in a non-history array that ends at D (aligned by its last element).
  const fwd = Array.from({ length: 120 }, (_, i) => {
    const t = T - 119 + i;
    if (t + 12 > T) return null;
    let s = 0;
    for (let k = 1; k <= 12; k++) s += ref.values[t + k];
    return roundTo(100 * s, 1);
  });
  (leaky.record as unknown as Record<string, unknown>).extra = fwd;
  const scan = noLeakScan(leaky, REFERENCES);
  assert.equal(scan.pass, false);
  assert.ok(scan.offenders.includes("history.scores.CM ~ r:EQ (monthly)"), scan.offenders.join("\n"));
  assert.ok(scan.offenders.includes("history.coords.g_lvl ~ r:EQ (12-month sum)"), scan.offenders.join("\n"));
  assert.ok(scan.offenders.includes("record.extra ~ r:EQ (forward 12-month sum)"), scan.offenders.join("\n"));
  for (const o of scan.offenders) assert.doesNotMatch(o, /\d\.\d/, "offenders name paths, never values");
});

test("validation: config hash, target count, history span, statisticsExamined", () => {
  const b = bundle();
  const outs = assembleAll(b);
  const bad = structuredClone(outs);
  bad.now.meta.configSha256 = "0".repeat(64);
  bad.history.months = bad.history.months.map((m) => addMonths(m, -1));
  bad.now.meta.statisticsExamined = 1;
  const v = validateOutputs(bad, b.previous, REFERENCES);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes("configSha256")));
  assert.ok(v.errors.some((e) => e.includes("regime-history.json: starts")));
  assert.ok(v.errors.some((e) => e.includes("statisticsExamined")));
});

// ---------------------------------------------------------------- rounding

test("rounding helpers", () => {
  assert.equal(roundTo(1.005, 2), 1.01);
  assert.equal(roundTo(-1.005, 2), -1.01);
  assert.equal(roundTo(2.675, 2), 2.68);
  assert.equal(roundTo(0.05, 1), 0.1);
  assert.equal(roundTo(1234.5, 0), 1235);
  assert.ok(Object.is(roundTo(-0.04, 1), 0), "−0 becomes 0");
  assert.ok(Number.isNaN(roundTo(NaN, 2)));
  assert.equal(roundStep(1.25, 0.5), 1.5);
  assert.equal(roundStep(-1.25, 0.5), -1.5);
  assert.equal(roundStep(-2.26, 0.5), -2.5);
  assert.equal(roundStep(0.3, 0.1), 0.3);
  assert.equal(roundStep(0.25, 0.1), 0.3);
  assert.equal(roundStep(-1.649, 1), -2);
  assert.ok(Object.is(roundStep(-0.04, 0.1), 0));
  assert.deepEqual(seriesJson(Float64Array.from([1.234, NaN, -0.005]), 2, 0), [1.23, null, -0.01]);
  assert.deepEqual(seriesJson(Float64Array.from([1, 2, 3]), 0, 1), [2, 3]);
  const parts = roundToSum([-0.7449, -0.5137, -0.3771, 0.1203, -0.0912, -0.0688, -0.0401, -0.0312, -0.0444, -0.0309], -1.8218, 1);
  assert.ok(Math.abs(parts.reduce((a, b) => a + b, 0) - -1.8) < 1e-9);
  assert.deepEqual(roundToSum([1, 2], 10, 1), [1, 2], "inconsistent inputs are rounded one by one");
});

test("largestRemainder sums to exactly 1", () => {
  let s = 7;
  for (let rep = 0; rep < 200; rep++) {
    const raw = Array.from({ length: 8 }, () => {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      return s / 2 ** 32;
    });
    const tot = raw.reduce((a, b) => a + b, 0);
    const ps = raw.map((x) => x / tot);
    if (Math.abs(ps.reduce((a, b) => a + b, 0) - 1) > 1e-9) continue;
    const r = largestRemainder(ps, 2);
    assert.equal(Math.round(r.reduce((a, b) => a + b, 0) * 100), 100);
    assert.ok(Math.abs(r.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    r.forEach((x, i) => assert.ok(Math.abs(x - ps[i]) < 0.01 + 1e-12));
  }
  assert.deepEqual(largestRemainder([1 / 3, 1 / 3, 1 / 3], 2), [0.34, 0.33, 0.33], "ties go to the earlier entry");
  assert.deepEqual(largestRemainder([0.25, 0.25, 0.5], 1), [0.3, 0.2, 0.5]);
  assert.deepEqual(largestRemainder([0.125, 0.125, 0.75], 1), [0.1, 0.1, 0.8], "the largest remainder wins");
  assert.throws(() => largestRemainder([0.5, 0.4], 2), /sum to/);
  assert.throws(() => largestRemainder([NaN, 1], 2));
});

// ---------------------------------------------------------------- files

test("outputDir", () => {
  assert.equal(outputDir("real"), "data");
  assert.equal(outputDir("blind"), join(".cache", "regime", "blind"));
});

test("atomic write: no .tmp files, formatting, and the previous files kept when validation fails", () => {
  const dir = join(TMP, "atomic");
  const b = bundle();
  const outs = assembleAll(b);
  const res = validateAndWrite(outs, b.previous, REFERENCES, dir);
  assert.equal(res.ok, true, firstIssues(res.errors));
  assert.equal(res.written.length, 4);
  assert.deepEqual(readdirSync(dir).sort(), ["regime-history.json", "regime-log.json", "regime-now.json", "regime-record.json"]);
  const nowText = readFileSync(join(dir, "regime-now.json"), "utf8");
  const histText = readFileSync(join(dir, "regime-history.json"), "utf8");
  assert.ok(nowText.startsWith('{\n  "meta"') && nowText.endsWith("}\n"));
  assert.ok(histText.endsWith("}\n") && !histText.slice(0, -1).includes("\n"), "history is minified");
  const before = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), "utf8")]));

  // An invalid set (a target row missing) writes nothing.
  const bad = structuredClone(outs);
  bad.now.targets.pop();
  const res2 = validateAndWrite(bad, b.previous, REFERENCES, dir);
  assert.equal(res2.ok, false);
  assert.deepEqual(res2.written, []);
  for (const [f, text] of Object.entries(before)) assert.equal(readFileSync(join(dir, f), "utf8"), text, `${f} kept`);
  assert.ok(!readdirSync(dir).some((f) => f.endsWith(".tmp")));

  // readPrevious reads them back; a held month writes now only.
  const { previous, warnings } = readPrevious(dir);
  assert.deepEqual(warnings, []);
  assert.deepEqual(previous.log, outs.log);
  assert.deepEqual(previous.now, outs.now);
  const held = heldNow(outs.now, official(true), { generatedAt: "2027-03-03T06:00:00.000Z", nextOfficialUpdate: "2027-04-01" });
  assert.deepEqual(writeOutputsAtomic({ now: held }, dir), [join(dir, "regime-now.json")]);
  assert.equal(readFileSync(join(dir, "regime-history.json"), "utf8"), before["regime-history.json"]);
  assert.ok(!readdirSync(dir).some((f) => f.endsWith(".tmp")));
});

test("the log on disk is never replaced by one that does not extend it; invalid files read as absent", () => {
  const dir = join(TMP, "guard");
  const b = bundle();
  const outs = assembleAll(b);
  writeOutputsAtomic({ log: outs.log }, dir);
  const shorter: RegimeLog = { about: LOG_ABOUT, entries: outs.log.entries.slice(0, 1) };
  assert.throws(() => writeOutputsAtomic({ now: outs.now, log: shorter }, dir), /not a prefix/);
  assert.ok(!existsSync(join(dir, "regime-now.json")), "nothing written when the guard fires");
  writeFileSync(join(dir, "regime-record.json"), "{ not json");
  writeFileSync(join(dir, "regime-history.json"), JSON.stringify({ months: [] }));
  const { previous, warnings } = readPrevious(dir);
  assert.equal(previous.record, null);
  assert.equal(previous.history, null);
  assert.equal(previous.now, null);
  assert.deepEqual(previous.log, outs.log);
  assert.equal(warnings.length, 2);
  writeFileSync(join(dir, "regime-log.json"), "{ broken");
  assert.throws(() => writeOutputsAtomic({ log: outs.log }, dir), /not valid JSON/);
});
