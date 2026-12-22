// Assembly, rounding, validation, the no-leak scan, the append-only log and
// atomic writes of the four committed files (owner I8; spec 5.7, 6.5–6.7;
// config "output", "live", "statisticsExamined", "specSearch").
//
// Destinations: real mode writes data/regime-now.json, regime-history.json,
// regime-record.json and regime-log.json; blind mode writes the same four
// names under .cache/regime/blind/ only (never data/); synthetic runs write
// nothing.
//
// Rounding (config output.rounding where it has a value; the rest are
// architect defaults, listed in ENGINE.md "Choices"):
// - z 2 dp; scores s 1 dp; probabilities 2 dp (memberships and mixes by
//   largest remainder so each set sums to exactly 1); spell mean pp to 0.5;
//   live call outcomes to 1 pp; log scores to live.scoreRounding (0.1);
// - pp fields (tilts, normals, why pp, Shapley pp, range80, pricing pp) 1 dp;
//   bp 0 dp; activeWeightPct 1 dp; Kish N 0 dp; shares 2 dp; percentiles 1
//   dp; p, q and pHolm 3 dp (never rounded to 0: floor at 0.001 when > 0);
//   icU, icA, icB, nullMean, ctR2 3 dp; cwT 2 dp; dBrier 4 dp; corr 3 dp;
//   teAnnPct 2 dp; RMSE 2 dp; measurementCov 4 dp; power 2 dp.
// Rounding happens only here; every other module works at full precision.
// Further conventions of this implementation:
// - a target row's why pp and Shapley pp are rounded together by largest
//   remainder so that they still sum to the rounded tilt (spec 4.6 "why +
//   Σ shapleyPp = tilt"); a card's why lines carry the row's rounded values;
// - history pricing paths: pp 2 dp, bp 0 dp (the fixtures' precision);
// - placeboRange is rounded outward (low down, high up) at 3 dp;
// - a failed splice's corr is rounded down when rounding would reach minCorr,
//   so pass = (corr ≥ minCorr) holds after rounding.

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CONFIG, CONFIG_SHA256, target as targetConfig } from "./config.ts";
import { calIndex } from "./engine-types.ts";
import { calibrationNullSize, calibrationNullSizeMeta } from "./evaluate.ts";
import type { CalibrationFile, EngineBundle, OfficialMonth, PreviousOutputs, RegimeOutputs, TakeawaysResult, Vec } from "./engine-types.ts";
import { BLOCK_IDS, COORD_IDS, NAME_IDS, PRICING_IDS, REGIME_AXES, TARGET_IDS } from "./ids.ts";
import { monthDiff, monthRange } from "./months.ts";
import { gapPctileAt, pricingHistory } from "./pricing.ts";
import { nextOfficialUpdate, obsMonthsAt } from "./realtime.ts";
import { REGIME_FILES } from "./schema.ts";
import { addDays } from "./sources.ts";
import type { Card, MacroOutcome, NoCall, NullSizeMeta, PricingRow, RegimeHistory, RegimeLog, RegimeLogEntry, RegimeNow, RegimeRecord, TargetRow, WhyLine } from "./schema.ts";
import { stateRows } from "./state.ts";
import type { Month, PricingId, TargetId } from "./types.ts";

// ================================================================ dependencies (injectable for tests)

/** The functions of other engine modules the assembly calls (defaults: the real ones). */
export type OutputDeps = {
  stateRows: typeof stateRows;
  obsMonthsAt: typeof obsMonthsAt;
  nextOfficialUpdate: typeof nextOfficialUpdate;
  pricingHistory: typeof pricingHistory;
};

const DEFAULT_DEPS: OutputDeps = { stateRows, obsMonthsAt, nextOfficialUpdate, pricingHistory };

/** Options of the assemblers: test replacements for other modules, and a sink for build warnings (console.warn when absent). */
export type AssembleOptions = { deps?: Partial<OutputDeps>; warnings?: string[] };

function depsOf(opts?: AssembleOptions): OutputDeps {
  return { ...DEFAULT_DEPS, ...opts?.deps };
}

function warn(opts: AssembleOptions | undefined, message: string): void {
  if (opts?.warnings) opts.warnings.push(message);
  else console.warn(`regime output: ${message}`);
}

/** Where a run writes: "data" (real mode) or ".cache/regime/blind" (blind mode), relative to the repository root. */
export function outputDir(mode: "real" | "blind"): string {
  if (mode === "real") return "data";
  if (mode === "blind") return join(".cache", "regime", "blind");
  throw new Error(`outputDir: no output directory for mode ${String(mode)}`);
}

// ================================================================ rounding

/** Relative tolerance for a decimal half that floating point stores just below .5 (1.005 × 100 = 100.4999…). */
const HALF_TOL = 1e-10;

/** m ≥ 0 rounded to an integer, half up (with the decimal-half tolerance). */
function roundHalfUpAbs(m: number): number {
  const f = Math.floor(m);
  return m - f >= 0.5 - HALF_TOL * Math.max(1, m) ? f + 1 : f;
}

/** x rounded to dp decimals (half away from zero); NaN stays NaN; −0 becomes 0. */
export function roundTo(x: number, dp: number): number {
  if (!Number.isFinite(x)) return x;
  const p = 10 ** dp;
  const r = (Math.sign(x) * roundHalfUpAbs(Math.abs(x) * p)) / p;
  return r === 0 ? 0 : r;
}

/** Number of decimals of a step as written (0.5 → 1, 0.1 → 1, 1 → 0, 0.25 → 2). */
function stepDecimals(step: number): number {
  const s = String(step);
  const e = s.indexOf("e-");
  if (e >= 0) return Number(s.slice(e + 2)) + (s.indexOf(".") >= 0 ? e - s.indexOf(".") - 1 : 0);
  const d = s.indexOf(".");
  return d < 0 ? 0 : s.length - d - 1;
}

/** x rounded to a multiple of step (0.5 pp, 1 pp, 0.1). */
export function roundStep(x: number, step: number): number {
  if (!Number.isFinite(x)) return x;
  if (!(step > 0)) throw new Error(`roundStep: step must be positive, got ${step}`);
  const k = Math.sign(x) * roundHalfUpAbs(Math.abs(x) / step);
  const r = roundTo(k * step, stepDecimals(step));
  return r === 0 ? 0 : r;
}

/** Round probabilities to dp decimals so they sum to exactly 1 (largest remainder; ties by input order). Input must sum to 1 within 1e-9. */
export function largestRemainder(ps: readonly number[], dp: number): number[] {
  if (!ps.length) return [];
  let sum = 0;
  for (const p of ps) {
    if (!Number.isFinite(p) || p < -1e-12) throw new Error(`largestRemainder: not a probability: ${p}`);
    sum += p;
  }
  if (!(Math.abs(sum - 1) <= 1e-9)) throw new Error(`largestRemainder: probabilities sum to ${sum}, not 1`);
  const scale = 10 ** dp;
  const units = ps.map((p) => Math.max(0, p) * scale);
  const floors = units.map((u) => Math.floor(u + 1e-9));
  const rem = units.map((u, i) => u - floors[i]);
  let k = scale - floors.reduce((a, b) => a + b, 0);
  const order = ps.map((_, i) => i).sort((a, b) => rem[b] - rem[a] || a - b);
  for (let j = 0; k > 0 && j < order.length; j++, k--) floors[order[j]]++;
  // k < 0 only when the +1e-9 nudge pushed floors past the total: take back from the smallest remainders.
  for (let j = order.length - 1; k < 0 && j >= 0; j--) {
    if (floors[order[j]] > 0) {
      floors[order[j]]--;
      k++;
    }
  }
  return floors.map((f) => roundTo(f / scale, dp));
}

/** Probabilities rounded by largest remainder after normalising a set that sums to 1 within the schema tolerance; null when the set is undefined (NaN) or far from 1. */
function roundProbs(ps: readonly number[], dp: number): number[] | null {
  let sum = 0;
  for (const p of ps) {
    if (!Number.isFinite(p) || p < 0) return null;
    sum += p;
  }
  if (!(Math.abs(sum - 1) <= CONFIG.output.validation.probSumTolerance)) return null;
  return largestRemainder(
    ps.map((p) => p / sum),
    dp,
  );
}

/**
 * Round values to dp decimals so that they sum to the rounded total (signed
 * largest remainder). Used for a tilt's why lines plus its Shapley parts. When
 * the values do not sum to the total within half a unit of dp (a producer
 * inconsistency), each is rounded on its own.
 */
export function roundToSum(values: readonly number[], total: number, dp: number): number[] {
  if (!values.length) return [];
  const plain = () => values.map((v) => roundTo(v, dp));
  if (!values.every(Number.isFinite) || !Number.isFinite(total)) return plain();
  let s = 0;
  for (const v of values) s += v;
  const unit = 10 ** -dp;
  if (!(Math.abs(s - total) < unit / 2)) return plain();
  const scale = 10 ** dp;
  const units = values.map((v) => v * scale);
  const floors = units.map((u) => Math.floor(u + 1e-9));
  const rem = units.map((u, i) => u - floors[i]);
  const want = Math.round(roundTo(total, dp) * scale);
  let k = want - floors.reduce((a, b) => a + b, 0);
  if (k < 0 || k > values.length) return plain();
  const order = values.map((_, i) => i).sort((a, b) => rem[b] - rem[a] || a - b);
  for (let j = 0; k > 0; j++, k--) floors[order[j]]++;
  return floors.map((f) => roundTo(f / scale, dp));
}

/** A p value for publication: 3 dp, at least 0.001 when positive, at most 1. */
function roundP(p: number): number {
  if (!Number.isFinite(p)) return p;
  if (p <= 0) return 0;
  return Math.min(1, Math.max(0.001, roundTo(p, 3)));
}

/** A Vec as a JSON series: rounded, null where NaN, from index `from` to the end. */
export function seriesJson(v: Vec, dp: number, from: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let i = Math.max(0, from); i < v.length; i++) {
    const x = v[i];
    out.push(Number.isFinite(x) ? roundTo(x, dp) : null);
  }
  return out;
}

const r1 = (x: number) => roundTo(x, 1);
const R = CONFIG.output.rounding;

// ================================================================ regime-now.json

/** meta.staleInputs: the official month's stale inputs, or, when a first run stepped back (R8), the candidate month's. */
function staleInputs(official: OfficialMonth): RegimeNow["meta"]["staleInputs"] {
  return (official.candidateHealth ?? official.health).stale.map((s) => ({ id: s.id, expected: s.expected, last: s.last ?? "" }));
}

/** True when regime-now.json must say the official month is held: a held run, or a first run that stepped back past a failing candidate (R8). */
export function nowHeld(official: OfficialMonth): boolean {
  return official.held || official.candidateHealth !== undefined;
}

/** Round a target row; records the rounded pp of each of its why lines (by object) for the cards. */
function roundRow(row: TargetRow, whyPp: Map<WhyLine, number>): TargetRow {
  const shapVals = row.shapleyPp ? BLOCK_IDS.map((b) => (row.shapleyPp as Record<string, number>)[b]) : [];
  const rounded = roundToSum([...row.why.map((w) => w.pp), ...shapVals], row.tiltPp12, 1);
  row.why.forEach((w, i) => whyPp.set(w, rounded[i]));
  const nWhy = row.why.length;
  return {
    id: row.id,
    status: row.status,
    s: roundTo(row.s, R.score),
    tiltPp12: r1(row.tiltPp12),
    normalPp12: r1(row.normalPp12),
    grade: row.grade,
    isCall: row.isCall,
    why: row.why.map((w, i) => ({ ...w, pp: rounded[i] })),
    shapleyPp: row.shapleyPp ? (Object.fromEntries(BLOCK_IDS.map((b, j) => [b, rounded[nWhy + j]])) as NonNullable<TargetRow["shapleyPp"]>) : null,
    triggers: row.triggers.map((t) => ({ ...t })),
  };
}

function roundCard(c: Card, whyPp: Map<WhyLine, number>): Card {
  return {
    target: c.target,
    kind: c.kind,
    headline: c.headline,
    direction: c.direction,
    tiltPp12: r1(c.tiltPp12),
    normalPp12: r1(c.normalPp12),
    range80: c.range80 ? [r1(c.range80[0]), r1(c.range80[1])] : null,
    rangeSpells: c.rangeSpells,
    grade: c.grade,
    basis: c.basis,
    status: { ...c.status },
    size: { units: c.size.units, activeWeightPct: roundTo(c.size.activeWeightPct, 1) },
    why: c.why.map((w) => ({ ...w, pp: whyPp.get(w) ?? r1(w.pp) })),
    regimeContext: c.regimeContext ? c.regimeContext.map((x) => ({ name: x.name, pp: r1(x.pp) })) : null,
    conflicts: [...c.conflicts],
    triggers: c.triggers.map((t) => ({ ...t })),
    record: {
      spells: c.record.spells,
      hit: roundTo(c.record.hit, R.probability),
      meanVsNormalPp: roundStep(c.record.meanVsNormalPp, R.spellMeanPp),
      liveMonths: c.record.liveMonths,
      liveIcU: c.record.liveIcU === null ? null : roundTo(c.record.liveIcU, 3),
    },
    flags: [...c.flags],
  };
}

function roundMacro(m: MacroOutcome): MacroOutcome {
  return {
    p: roundTo(m.p, R.probability),
    benchmark: roundTo(m.benchmark, R.probability),
    baseRate: roundTo(m.baseRate, R.probability),
    supported: m.supported,
    dBrier: roundTo(m.dBrier, 4),
    pPen: roundP(m.pPen),
    loro: m.loro,
    sentence: m.sentence,
  };
}

/** record.pricing[].gapPctile (1 dp, null when unavailable) and gapPctileN at D: pricing.gapPctileAt, the same values regime-now's pricing rows carry. */
function gapPctileFields(id: PricingId, prep: EngineBundle["pricing"]["prepared"][PricingId], run: EngineBundle["pricing"]["runs"][PricingId], t: number): { gapPctile: number | null; gapPctileN: number } {
  const gp = gapPctileAt(id, prep, run, t);
  return { gapPctile: gp.gapPctile === null ? null : roundTo(gp.gapPctile, 1), gapPctileN: gp.gapPctileN };
}

function roundPricing(p: PricingRow): PricingRow {
  const dp = p.unit === "bp" ? 0 : 1;
  return {
    id: p.id,
    unit: p.unit,
    now: roundTo(p.now, 1),
    obsMonth: p.obsMonth,
    marketImplied: roundTo(p.marketImplied, dp),
    dataOnly: roundTo(p.dataOnly, dp),
    gap: roundTo(p.gap, dp),
    flagged: p.flagged,
    badge: p.badge,
    pPen: roundP(p.pPen),
    convergenceShare: roundTo(p.convergenceShare, R.probability),
    ...(p.convergenceN === undefined ? {} : { convergenceN: p.convergenceN }),
    ...(p.convergenceHits === undefined ? {} : { convergenceHits: p.convergenceHits }),
    ...(p.gapPctile === undefined ? {} : { gapPctile: p.gapPctile === null ? null : roundTo(p.gapPctile, 1) }),
    ...(p.gapPctileN === undefined ? {} : { gapPctileN: p.gapPctileN }),
    sentence: p.sentence,
  };
}

function roundNoCall(n: NoCall | null): NoCall | null {
  if (!n) return null;
  return {
    nearest: n.nearest.map((x) => ({ target: x.target, grade: x.grade, lacks: [...x.lacks], trigger: x.trigger ? { ...x.trigger } : null })),
    noCallShare: roundTo(n.noCallShare, R.probability),
  };
}

function roundVerdict(v: TakeawaysResult["verdict"]): RegimeNow["verdict"] {
  const band = (b: { mean: number; lo: number; hi: number }) => ({ mean: r1(b.mean), lo: r1(b.lo), hi: r1(b.hi) });
  return {
    kind: v.kind,
    sentence: v.sentence,
    sinceLastMonth: [...v.sinceLastMonth],
    operativeRungs: [...v.operativeRungs],
    chance: {
      tests: v.chance.tests,
      rawPasses: v.chance.rawPasses,
      rawExpected: band(v.chance.rawExpected),
      watchExpected: band(v.chance.watchExpected),
      expectedFalseCalls: roundTo(v.chance.expectedFalseCalls, 2),
    },
  };
}

/** The four rounded takeaway blocks of regime-now (verdict, cards, no-call, targets), cards carrying their row's rounded why pp. */
function roundTakeaways(tk: TakeawaysResult): Pick<RegimeNow, "verdict" | "calls" | "watch" | "noCall" | "targets"> {
  const whyPp = new Map<WhyLine, number>();
  const targets = tk.targets.map((r) => roundRow(r, whyPp));
  return {
    verdict: roundVerdict(tk.verdict),
    calls: tk.calls.map((c) => roundCard(c, whyPp)),
    watch: tk.watch.map((c) => roundCard(c, whyPp)),
    noCall: roundNoCall(tk.noCall),
    targets,
  };
}

function roundRegime(b: EngineBundle, t: number): RegimeNow["regime"] {
  const now = b.regimes.now;
  const ps = roundProbs(
    now.names.map((n) => n.p),
    R.probability,
  );
  if (!ps) throw new Error(`regime-now: the memberships at ${b.ctx.D} are undefined or do not sum to 1`);
  const f12 = b.analog.forward12.length === NAME_IDS.length ? roundProbs(b.analog.forward12, R.probability) : null;
  const cov = now.measurementCov.map((row, i) => row.map((_, j) => roundTo(now.measurementCov[Math.min(i, j)][Math.max(i, j)], 4)));
  const pct = b.analog.novelty.pct[t];
  return {
    names: now.names.map((n, i) => ({ id: n.id, label: n.label, p: ps[i] })),
    modal: now.modal,
    since: now.since,
    mixed: now.mixed,
    inflationDir: { p: roundTo(now.inflationDir.p, R.probability), word: now.inflationDir.word },
    display: now.display,
    alert: now.alert,
    chips: now.chips.map((c) => ({ id: c.id, label: c.label, word: c.word, z: c.z === null || !Number.isFinite(c.z) ? null : roundTo(c.z, R.z), native: c.native, obsMonth: c.obsMonth })),
    frameNote: now.frameNote,
    altFrame: { modal: now.altFrame.modal, p: roundTo(now.altFrame.p, R.probability) },
    flips: typeof now.flips === "string" ? now.flips : now.flips.map((f) => ({ ...f })),
    novelty: { pct: roundTo(pct, 1), unusual: b.analog.novelty.unusual[t] === 1 },
    analogs: {
      kish: roundTo(b.analog.kish, 0),
      spells80: b.analog.spells80,
      spells: b.analog.spells.map((s) => ({
        start: s.start,
        end: s.end,
        share: roundTo(s.share, R.probability),
        regime: s.regime,
        outcomes: s.outcomes.map((o) => ({ target: o.target, pp12: roundStep(o.pp12, R.spellMeanPp) })),
      })),
    },
    forward12: f12 ? NAME_IDS.map((id, i) => ({ id, p: f12[i] })) : [],
    measurementCov: cov,
  };
}

/**
 * data/regime-now.json from the bundle: meta (version, CONFIG_SHA256,
 * codeRev, generatedAt, decisionMonth, obsMonths per coordinate, marketsAsOf,
 * officialHeld false, staleInputs from health (non-core included, last ""
 * when never available), nextOfficialUpdate, statisticsExamined.total),
 * verdict, calls, watch, watchOnMain (from the chance meter; false when no
 * Watch cards), noCall, macro, pricing, regime (RegimeResult.now plus
 * analogs, novelty {pct at D, unusual}, forward12 with labels; names with
 * labels), state (state.stateRows), targets (s = evaluation.scores at D, which
 * are descriptive scores when evaluation.scoreKind is "descriptive"),
 * provisional null. Rounded.
 */
export function assembleNow(b: EngineBundle, opts?: AssembleOptions): RegimeNow {
  const deps = depsOf(opts);
  const D = b.ctx.D;
  const t = calIndex(b.ctx.cal, D);
  if (t !== b.ctx.cal.n - 1) throw new Error(`assembleNow: D ${D} is not the calendar's last month`);
  const tk = roundTakeaways(b.takeaways);
  return {
    meta: {
      version: CONFIG.version,
      configSha256: CONFIG_SHA256,
      codeRev: b.codeRev,
      generatedAt: b.generatedAt,
      decisionMonth: D,
      obsMonths: deps.obsMonthsAt(D),
      marketsAsOf: b.marketsAsOf,
      officialHeld: nowHeld(b.official),
      staleInputs: staleInputs(b.official),
      // A stepped-back first run: the candidate becomes official as soon as its inputs arrive, so the next update is the next daily run (R8).
      nextOfficialUpdate: nowHeld(b.official) ? addDays(b.ctx.runDate, 1) : deps.nextOfficialUpdate(D),
      statisticsExamined: CONFIG.statisticsExamined.total,
    },
    verdict: tk.verdict,
    calls: tk.calls,
    watch: tk.watch,
    watchOnMain: b.evaluation.chance.watchOnMain && tk.watch.length > 0,
    noCall: tk.noCall,
    macro: { rec: roundMacro(b.takeaways.macro.rec), inf: roundMacro(b.takeaways.macro.inf) },
    pricing: b.takeaways.pricing.map(roundPricing),
    regime: roundRegime(b, t),
    state: deps.stateRows(b.panel, D).map((s) => ({ ...s, z: roundTo(s.z, R.z), pct: roundTo(s.pct, 1), d1: roundTo(s.d1, R.z), d3: roundTo(s.d3, R.z) })),
    targets: tk.targets,
    provisional: null,
  };
}

// ================================================================ regime-history.json

/** Memberships per month rounded by largest remainder; an undefined month carries the previous month's (choice 31), reported in one warning per series. */
function historyNames(names: readonly Vec[], axisP: readonly Vec[], from: number, months: readonly Month[], key: string, opts: AssembleOptions | undefined): Record<string, number[]> {
  const out: number[][] = NAME_IDS.map(() => []);
  const carried: string[] = [];
  let prev: number[] | null = null;
  months.forEach((m, i) => {
    const t = from + i;
    const ps = roundProbs(
      names.map((v) => v[t]),
      R.probability,
    );
    const missingAxes = () => REGIME_AXES.filter((_, a) => !Number.isFinite(axisP[a]?.[t])).join(", ") || "none";
    let use: number[];
    if (ps) use = ps;
    else if (prev) {
      use = prev;
      carried.push(`${m} (axes missing: ${missingAxes()})`);
    } else {
      use = NAME_IDS.map(() => NaN);
      warn(opts, `history.${key}: memberships undefined at ${m}, the first history month (axes missing: ${missingAxes()}); nothing to carry forward, validation will fail (run --state-only and check dataHealth.firstStateMonths)`);
    }
    use.forEach((p, k) => out[k].push(p));
    if (ps) prev = ps;
  });
  if (carried.length) warn(opts, `history.${key}: memberships undefined at ${carried.join("; ")}; carried forward from the previous month`);
  return Object.fromEntries(NAME_IDS.map((id, k) => [id, out[k]]));
}

/** A pricingHistory series aligned with the history months: trailing `n` entries (the arrays end at D), padded at the front when short. */
function alignTail<T>(arr: readonly T[], n: number, pad: T): T[] {
  if (arr.length >= n) return arr.slice(arr.length - n);
  return [...Array.from({ length: n - arr.length }, () => pad), ...arr];
}

/**
 * data/regime-history.json: months regimes.historyFrom..D; coords (realtime
 * panel z); names (published ribbon: live months as logged); namesHindsight
 * (latest-vintage memberships); scores (evaluation.scores per target);
 * status (evaluation.status); rec / inf (P_analog), recBenchmark /
 * infBenchmark (P_bench); pricing per row (pricing.pricingHistory); nber.
 * HISTORY IS NOT REWRITTEN (spec 6.5): for every month with a log entry,
 * names, scores (the logged s), status (calls → "C", watch → "W"), rec and
 * inf are copied from the log, never recomputed.
 * names / namesHindsight are non-nullable in the schema: a month whose
 * memberships are undefined gets the previous month's. This DOES happen on
 * real data: in the real-time panel, decision month 2025-11 has no Oct-2025
 * CPI (the gap fill needs the Nov value, published 2025-12-18) and shutdown
 * vintages can miss t − 1 for payrolls and unemployment, so the inflation
 * and growth axes are NaN there. Every carried month is listed in a build
 * warning (opts.warnings, else console.warn). If regimes.historyFrom itself is
 * undefined there is nothing to carry and validation fails with an error
 * naming the axis (run --state-only first: dataHealth.firstStateMonths shows
 * the emergent first months).
 */
export function assembleHistory(b: EngineBundle, opts?: AssembleOptions): RegimeHistory {
  const deps = depsOf(opts);
  const cal = b.ctx.cal;
  const D = b.ctx.D;
  const hFrom = CONFIG.regimes.historyFrom;
  const from = calIndex(cal, hFrom);
  if (from < 0) throw new Error(`assembleHistory: regimes.historyFrom ${hFrom} is outside the calendar ${cal.start}..${cal.end}`);
  const months = monthRange(hFrom, D);
  const n = months.length;

  const coords = Object.fromEntries(COORD_IDS.map((id) => [id, seriesJson(b.panel.z[id], R.z, from)])) as RegimeHistory["coords"];
  const names = historyNames(b.regimes.published, b.regimes.realtime.axisP, from, months, "names", opts) as RegimeHistory["names"];
  const namesHindsight = historyNames(b.regimes.hindsight.names, b.regimes.hindsight.axisP, from, months, "namesHindsight", opts) as RegimeHistory["namesHindsight"];
  const scores = Object.fromEntries(TARGET_IDS.map((id, k) => [id, seriesJson(b.evaluation.scores[k], R.score, from)])) as RegimeHistory["scores"];
  const status = Object.fromEntries(TARGET_IDS.map((id, k) => [id, b.evaluation.status[k].slice(from, from + n)])) as RegimeHistory["status"];
  const prob = (v: Vec | null) => (v ? seriesJson(v, R.probability, from) : months.map(() => null));
  const rec = prob(b.macro.runs.rec.pAnalog);
  const inf = prob(b.macro.runs.inf.pAnalog);
  const recBenchmark = prob(b.macro.runs.rec.pBench);
  const infBenchmark = prob(b.macro.runs.inf.pBench);

  const pricing = Object.fromEntries(
    PRICING_IDS.map((id) => {
      const h = deps.pricingHistory(b.pricing, id);
      const dp = b.pricing.prepared[id].unit === "bp" ? 0 : 2;
      const rnd = (a: readonly (number | null)[]) => alignTail(a, n, null).map((x) => (x === null || !Number.isFinite(x) ? null : roundTo(x, dp)));
      return [id, { marketImplied: rnd(h.marketImplied), dataOnly: rnd(h.dataOnly), actual: rnd(h.actual), flagged: alignTail(h.flagged, n, false) }];
    }),
  ) as RegimeHistory["pricing"];

  // Live months: copied from the log, never recomputed.
  const index = new Map(months.map((m, i) => [m, i]));
  for (const e of b.previous.log?.entries ?? []) {
    const i = index.get(e.decisionMonth);
    if (i === undefined) continue;
    for (const id of NAME_IDS) names[id][i] = e.names[id];
    const calls = new Set(e.calls.map((c) => c.target));
    const watch = new Set(e.watch);
    for (const id of TARGET_IDS) {
      scores[id][i] = e.s[id];
      status[id][i] = calls.has(id) ? "C" : watch.has(id) ? "W" : "";
    }
    rec[i] = e.rec;
    inf[i] = e.inf;
  }

  const nber: [Month, Month][] = [];
  for (const [a, z] of b.macro.nber) {
    if (z < hFrom || a > D) continue;
    nber.push([a < hFrom ? hFrom : a, z > D ? D : z]);
  }

  return { months, coords, names, namesHindsight, scores, status, rec, inf, recBenchmark, infBenchmark, pricing, nber };
}

// ================================================================ regime-record.json

/** The day config v1.0.0 was frozen and hashed (commit c8bd92d); the pre-unblinding fixes and amendments A8 and A9 were made the same day. */
const METHOD_LOG_DATE = "2026-12-21";
/**
 * The day of the lead's decisions on the A9 review (A9-STAT-1/2/3), before the full calibration run and any return-based
 * result. Dates here are America/New_York, as every engine date (sources.zonedDate): the decisions were made in the evening
 * of 2026-12-21 there, about two hours before the unblinded run of the same evening.
 */
const METHOD_LOG_DATE_A9_REVIEW = "2026-12-21";

const CAL_CFG = CONFIG.evaluation.calibration;
const GRADES_CFG = CONFIG.evaluation.grades;

/**
 * The method's history before unblinding, oldest first (record.variantLog
 * starts with these; plain English for the Method page). Each entry carries
 * the config version it belongs to and the date it was made; kSpec (5) is
 * unchanged throughout, since none of them followed from a look at real
 * return results. The 1.0.0 entries record the frozen version and the
 * reviewer fixes made before unblinding (config unchanged), including the
 * readings the lead confirmed for 1.1.0: F1 (conditional per-target null),
 * LA-1 (pseudo-real-time vintage), CONF-1 (INTL long legs) and CONF-3
 * (convergenceN). The 1.1.0 entries are amendment A8: the forward-only main
 * placebo, its consequence for the Moderate bar (a lone target cannot reach
 * it before decision month 2027-09; A8-STAT-1), the placebo floor overstating
 * the evidence and the grading bars' calibration rows (A8-STAT-2), the A8
 * review's fixes (the chance meter under a closed effective gate, A8-MIN-5;
 * the system-gate row must be calibrated, A8-MIN-6), the confirmation of the
 * four readings, power, the calibration at production density and the
 * calibrated system gate. The 1.2.0 entries are amendment A9 (decided before
 * the full calibration run and before any return-based result): failures
 * scoped to the failing test (an oversize rung cannot pass, an oversize
 * target is capped at Watch), the run rule, and the lead's confirmations of
 * A8-STAT-1, A8-STAT-2 (with the p-floor rows) and A8-CONF-4, K_spec still
 * 5, and (dated METHOD_LOG_DATE_A9_REVIEW, the same day in New York time) the A9 review's lead decisions
 * A9-STAT-1/2 (an oversize test enters the others' corrections as p = 1) and
 * A9-STAT-3 (per-set rows reported only). Entries made before unblinding may still be reworded: a blind record's
 * log is rebuilt from this list every run.
 */
export const METHOD_LOG: readonly { version: string; date: string; change: string }[] = [
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change: "Initial version: the method, every threshold and the number of specifications searched (5) were fixed in config v1.0.0 and hashed before the engine was run on real returns.",
  },
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change:
      "Fix before unblinding (F1): each target's placebo test keeps today's selected signal set in every shuffled draw, so a target is compared with shuffles of the same model. The draws' own selections are used only to count how often chance alone opens the system gate; the chance meter's expected calls and Watch items keep today's selection, as the target tests do.",
  },
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change:
      "Fix before unblinding (F2, F3): the power estimates test a planted predictor against a null of the same statistic, with the same family-wise correction as the real test (Westfall-Young step-down, then times 5 for the specifications searched); rung 4 keeps its input fixed.",
  },
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change:
      "Fix before unblinding (F5): the null-size calibration runs each target's test with the signal set forced on, so every gated test is actually exercised; if any gated test is never exercised, nothing is graded.",
  },
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change:
      "Fix before unblinding (LA-1): months before the real-time record starts read the data as published on the last day of the month before evaluation starts (or of the decision month, if that is earlier), so later revisions cannot leak in.",
  },
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change:
      "Fix before unblinding (CONF-1, R1): the international-equity splices are checked by comparing their two long legs, as the spec's splice table says, and the state inputs built from returns read the returns before the per-target data checks.",
  },
  {
    version: "1.0.0",
    date: METHOD_LOG_DATE,
    change:
      "Fix before unblinding (CONF-3): each market-pricing readout shows how many flagged months its 'the data then moved toward markets' share is based on, so a share over no months is not read as a 0% record.",
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change:
      "Version 1.1.0 (amendment A8, before unblinding): the main placebo test now shifts time forward only, half as many draws as before (539 instead of 1,078 for a November 2026 decision month). A time-reversed shift lets the trend signal share terms with the outcome, which made the test too strict: on pure-noise data rung 1 passed 0.7% of the time instead of the nominal 5% (5.0% with forward shifts only). The macro and pricing tests keep both directions: their real results were already computed during blind development, so changing them now would be a change made after seeing results. The number of specifications searched stays 5: the change was decided on synthetic data, without seeing any real return result.",
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change: `Version 1.1.0 (amendment A8), a consequence recorded before unblinding: with forward shifts only, the main tests have 539 draws for a November 2026 decision month, so the smallest p any one test can reach is 1 in 540. After the Benjamini-Hochberg step over the 11 assets and the times-5 penalty, one asset on its own can reach at best q = 5 × 11 / 540 ≈ 0.102, just above the Moderate bar of ${GRADES_CFG.moderate.qBHPenMax}. Until the main tests have 549 draws (decision month September 2027), a Moderate grade, and so a call, needs at least two assets that each beat every draw (in general, k assets whose p values are all at most k − 1 in 540). Strong needs ${GRADES_CFG.strong.liveMonthsMin} live months and is not possible before then in any case.`,
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change:
      "Version 1.1.0 (amendment A8), recorded before unblinding: when the predictors are persistent, neighbouring shifts give nearly the same statistic, and the shifts within 59 months of the real alignment are left out, so the 539 draws act like far fewer independent ones. On synthetic data with no predictability the real alignment beat every draw about five times as often as 1 in 540, and the system gate opened about 3.5% of the time against the 1% it is designed for (0.05 divided by the penalty of 5). A p value at its floor therefore overstates the evidence. The null-size calibration now also reports the false-alarm rates of the Strong and Moderate bars and of the system gate as built, each beside its design level; which tests gate and the pass rule are unchanged.",
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change:
      "Fixes before unblinding (amendment A8 review): when the calibration check or a system demotion stops grading, the chance meter's expected calls and Watch items are 0, as the observed ones are; and a calibration file whose system-gate row is not marked calibrated is refused at the production draw density, where the gate can open.",
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change:
      "Version 1.1.0 (amendment A8) confirms four readings made before unblinding as part of the method: each target's placebo test keeps today's selected signal set (F1); months before the real-time record read the data as published just before evaluation starts (LA-1); the international-equity splices compare their long legs (CONF-1); and each market-pricing readout shows how many flagged months its share is based on (CONF-3).",
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change: "Version 1.1.0 (amendment A8): the power estimates use every second forward shift, at most 200 draws, to match the forward-only main test.",
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change: `Version 1.1.0 (amendment A8): the null-size calibration runs at the production draw density (every forward shift) on at least ${CAL_CFG.minDatasets} synthetic datasets, about ${CAL_CFG.targetMinutes} minutes of computing, and its result is committed as ${CAL_CFG.file} so the scheduled builds can grade; without a passing file nothing is graded.`,
  },
  {
    version: "1.1.0",
    date: METHOD_LOG_DATE,
    change: `Version 1.1.0 (amendment A8): with every forward shift the system gate can open on noise data (its smallest possible corrected p is about 0.037, below 0.05), so its false-opening rate is now calibrated too and must be at most ${roundTo(CAL_CFG.maxRejection * 100, 1)}% for the calibration to pass.`,
  },
  {
    version: "1.2.0",
    date: METHOD_LOG_DATE,
    change: `Version 1.2.0 (amendment A9, decided before the full calibration run and before any return-based result, on synthetic evidence only): a calibration problem now has the scope of the test it concerns. Nothing is graded only when the calibration as a whole cannot be used: the file is missing or unreadable, was made for another configuration or method, has fewer than ${CAL_CFG.minDatasets} synthetic datasets, ran at another draw density, lacks one of the 15 gated tests, or the system gate opened on more than ${roundTo(CAL_CFG.maxRejection * 100, 1)}% of the noise datasets. A single test that fires too often on pure noise (more than ${roundTo(CAL_CFG.maxRejection * 100, 1)}% of the time, against a nominal ${roundTo(CAL_CFG.nominal * 100, 1)}%) is marked oversize instead. An oversize signal rung cannot pass: it cannot open the system gate or join the signals in use. An oversize asset can be on Watch but never a call, and carries the flag "${CAL_CFG.onOversize.flag}". The chance meter applies the same rules in every placebo draw. Reason: the measured rates have standard errors of up to about 1.5 percentage points, and synthetic pilots put several true rates near 6-7%, so stopping everything because of one row would mostly be a false alarm about that row. The number of specifications searched stays 5.`,
  },
  {
    version: "1.2.0",
    date: METHOD_LOG_DATE,
    change: `Version 1.2.0 (amendment A9), the run rule: the full calibration runs once, at the configured size (at least ${CAL_CFG.minDatasets} datasets, about ${CAL_CFG.targetMinutes} minutes, every forward shift). Its result stands for this version; it is not re-run with other seeds or sizes. The calibration file records this rule, and files made under the earlier pass rule are refused.`,
  },
  {
    version: "1.2.0",
    date: METHOD_LOG_DATE,
    change: `Version 1.2.0 confirms a consequence of amendment A8 as pre-registered (A8-STAT-1): until the main tests have 549 draws (decision month September 2027), one asset on its own cannot reach Moderate, because its best corrected q (the false-discovery measure behind the Moderate grade) is about 0.102, above the ${GRADES_CFG.moderate.qBHPenMax} bar. This makes calls harder, not easier, so it stays.`,
  },
  {
    version: "1.2.0",
    date: METHOD_LOG_DATE,
    change: "Version 1.2.0 (A8-STAT-2): the calibration reports, beside their design levels and without gating them, how often the system gate and the Strong and Moderate bars pass on pure noise, and how often a test beats every placebo draw, so that its p value sits at the floor of 1 in (draws + 1), about 1 in 540. Neighbouring placebo shifts give nearly the same result, so a p value at its floor overstates the evidence, and the system gate opens on noise more often than the 1% the search penalty aims at.",
  },
  {
    version: "1.2.0",
    date: METHOD_LOG_DATE,
    change: "Version 1.2.0 confirms (A8-CONF-4): the chance meter grades each placebo draw with this month's selected signals and this month's gate (the calibration check and any demotion included), as the per-asset tests do. Each draw's own re-selection of signals is used only to report how often chance alone opens the system gate.",
  },
  {
    version: "1.2.0",
    date: METHOD_LOG_DATE_A9_REVIEW,
    change: "Version 1.2.0, decided after the review of amendment A9 and still before the full calibration run and any return-based result: an oversize test cannot help any other test pass. The corrections for testing several things at once keep their size (4 signal rungs, 11 assets at one month), but they treat an oversize rung or asset as if it had found nothing (p = 1), in the month's own tests and in every placebo draw. Without this, an oversize test at its best possible p could make another rung pass or, before September 2027, be the second test that lets another asset reach Moderate. The oversize test's own figures are still shown as it scored them. The calibration also reports, without gating them, how often each asset's 1-month test fires on pure noise under each single forced set of signals; the oversize rule stays on the pooled row the configuration names.",
  },
];

/** The changes of METHOD_LOG after the initial version (the method notes a reader sees before any demotion). */
export const PRE_UNBLINDING_CHANGES: readonly string[] = METHOD_LOG.slice(1).map((e) => e.change);

/**
 * record.nullSize as published: evaluate.calibrationNullSize of the committed
 * calibration file (data/regime-calibration.json), rejection5 to 3 dp. The
 * build's skip key compares the same value (build-regime.calibrationState).
 */
export function publishedNullSize(file: CalibrationFile | null): RegimeRecord["nullSize"] {
  return calibrationNullSize(file).map((x) => ({ test: x.test, rejection5: roundTo(x.rejection5, 3) }));
}

/** x (> 0) to `digits` significant digits (half away from zero); 0 and non-finite values as they are. */
export function roundSig(x: number, digits: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const dp = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(x))));
  return roundTo(x, dp);
}

/**
 * x rounded UP to dp decimals (towards +∞), with a 1e-9 relative tolerance so
 * a value that is already on the grid in decimal (0.0812 stored as
 * 0.08120000000000001) is not pushed up a step.
 */
export function ceilTo(x: number, dp: number): number {
  if (!Number.isFinite(x)) return x;
  const p = 10 ** dp;
  const m = x * p;
  const r = Math.ceil(m - 1e-9 * Math.max(1, Math.abs(m))) / p;
  return r === 0 ? 0 : r;
}

/**
 * An oversize rate as published (A9 review, A9-TEXT-1): 5 dp, but never on or
 * below the limit it exceeds; when 5 dp would land there (a rate within
 * 0.000005 above it) it is rounded UP instead (ceilTo), so a rate above the
 * limit stays above it as published: 0.0750100 → 0.07501, 0.0750040 → 0.07501.
 */
export function publishedOversizeRate(rate: number, limit: number = CAL_CFG.maxRejection): number {
  const r = roundTo(rate, 5);
  return rate > limit && r <= limit ? ceilTo(rate, 5) : r;
}

/**
 * record.nullSizeMeta as published: evaluate.calibrationNullSizeMeta of the
 * same file (null with no file of this configuration and method), the system
 * gate's rate and every family-wise rate to 3 dp, design levels to 6
 * significant digits (the p-floor rows' floor 1/(1 + draws), 1/540 =
 * 0.00185185, must read back as the calibration's draw count: round(1/level)
 * − 1; A9 review, INT-A9-5), se to 4 dp, n as is; the oversize list's rates
 * by publishedOversizeRate (5 dp, never on or below the 0.075 limit, e.g.
 * 0.075010 → 0.07501, where 4 dp gave 0.0750 and read as equal to the limit;
 * A9 review, A9-TEXT-1); byTargetSet (A9-STAT-3, reported) rates and se to 4 dp.
 * The skip key compares it too.
 */
export function publishedNullSizeMeta(file: CalibrationFile | null): NullSizeMeta | null {
  const m = calibrationNullSizeMeta(file);
  if (!m) return null;
  return {
    ...m,
    directions: [...m.directions],
    systemGate: m.systemGate ? { rejection5: roundTo(m.systemGate.rejection5, 3), calibrated: m.systemGate.calibrated } : null,
    familyWise: (m.familyWise ?? []).map((f) => ({
      family: f.family,
      rejection5: roundTo(f.rejection5, 3),
      designLevel: f.designLevel === null ? null : roundSig(f.designLevel, 6),
      n: f.n ?? null,
      se: f.se === null || f.se === undefined ? null : roundTo(f.se, 4),
    })),
    oversize: (m.oversize ?? []).map((o) => ({ test: o.test, rejection5: publishedOversizeRate(o.rejection5), consequence: o.consequence })),
    runRule: m.runRule ?? null,
    byTargetSet: (m.byTargetSet ?? []).map((b) => ({ target: b.target, set: b.set, rejection5: roundTo(b.rejection5, 4), n: b.n, se: b.se === null ? null : roundTo(b.se, 4) })),
  };
}

/** The variant log of a record with no unblinded predecessor: METHOD_LOG, each with kSpec = specSearch.kSpec. */
export function seedVariantLog(): RegimeRecord["variantLog"] {
  return METHOD_LOG.map((e) => ({ version: e.version, date: e.date, change: e.change, kSpec: CONFIG.specSearch.kSpec }));
}

/** The text a blind record carries in meta.unblindedAt (never a date). */
export const BLIND_UNBLINDED_AT = "blind run";

function isDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/**
 * data/regime-record.json: meta (inputsSha256, configSha256, version, draws
 * with each family's id, unblindedAt: the bundle's value; in blind mode the text "blind run", never
 * a date, so a blind record can never satisfy the real-mode guard), ladder
 * (LadderRow without its extra `p`: the schema is strict), targets (record
 * rows from TargetEvaluation, splice row of the target's live-tail splice or
 * null; decades only those with months, as TargetEvaluation lists them),
 * splices (target splices, cash, state splices; SpliceCheck without its
 * extra `n`), macro, pricing, calibration (regimes), power, mde, chance,
 * nullSize (evaluate.calibrationNullSize of the committed calibration file,
 * data/regime-calibration.json: per gated test the calibration exercised,
 * rejection5 to 3 dp; a test it never exercised is not calibrated and is left
 * out; empty when the file is missing or of another config or method),
 * nullSizeMeta (publishedNullSizeMeta: datasets, method, density, pass,
 * accepted, createdAt and the system gate's rate of that file; null when
 * nullSize has no file behind it), pricing rows with convergenceN,
 * convergenceHits and gapPctile / gapPctileN (the values regime-now carries),
 * oldRuleCalibration, statisticsExamined ({oldPage:
 * CONFIG.statisticsExamined.oldPage.total, pilots: …pilots.total, v1, total};
 * the config nests oldPage and pilots as objects), variantLog (the previous
 * record's when that record was unblinded, else seedVariantLog, i.e.
 * METHOD_LOG; then any METHOD_LOG entry missing from it; then one entry per
 * evaluation.demotions item: version CONFIG.version, date the run date,
 * change "demotion: <target or system>: <reason>", kSpec unchanged; an
 * identical change already in the log is not repeated), dataDepth.
 */
export function assembleRecord(b: EngineBundle): RegimeRecord {
  const ev = b.evaluation;
  const t = calIndex(b.ctx.cal, b.ctx.D);
  const blind = b.ctx.mode === "blind";
  const unblindedAt = blind ? BLIND_UNBLINDED_AT : b.unblindedAt;

  // Splices: drop n, keep the first row per id; pass = (corr ≥ minCorr) must survive rounding.
  const seen = new Set<string>();
  const splices: RegimeRecord["splices"] = [];
  for (const s of b.splices) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    let corr = roundTo(s.corr, 3);
    // A failed splice has corr < minCorr; rounding down keeps it below (floor(corr) ≤ corr < minCorr).
    if (!s.pass && corr >= s.minCorr) corr = roundTo(Math.floor(s.corr * 1000) / 1000, 3);
    splices.push({ id: s.id, target: s.target, academic: s.academic, tail: s.tail, overlap: [s.overlap[0], s.overlap[1]], corr, minCorr: s.minCorr, teAnnPct: Math.max(0, roundTo(s.teAnnPct, 2)), pass: s.pass });
  }
  const spliceById = new Map(splices.map((s) => [s.id, s]));

  const targets: RegimeRecord["targets"] = ev.targets.map((e) => {
    const cfgSplices = targetConfig(e.id).splices;
    const tail = cfgSplices.length ? spliceById.get(cfgSplices[cfgSplices.length - 1].id) : undefined;
    let [lo, hi] = e.placeboRange;
    lo = Math.floor(lo * 1000 + 1e-9) / 1000;
    hi = Math.ceil(hi * 1000 - 1e-9) / 1000;
    if (!(lo < hi)) {
      lo = roundTo(lo - 0.001, 3);
      hi = roundTo(hi + 0.001, 3);
    }
    return {
      id: e.id,
      start: e.start,
      h1: { icU: roundTo(e.h1.icU, 3), pct: roundTo(e.h1.pct, 1), pWY: roundP(e.h1.pWY), pPen: roundP(e.h1.pPen), q: roundP(e.h1.q) },
      h12: { icU: roundTo(e.h12.icU, 3), pct: roundTo(e.h12.pct, 1) },
      icA: roundTo(e.icA, 3),
      icB: roundTo(e.icB, 3),
      decades: e.decades.map((d) => ({ decade: d.decade, icU: roundTo(d.icU, 3) })),
      lodo: e.lodo,
      loeo: e.loeo,
      spells: e.spells.map((s) => ({ start: s.start, end: s.end, sign: s.sign, meanYSign: s.meanYSign, meanVsNormalPp: roundStep(s.meanVsNormalPp, R.spellMeanPp) })),
      callRecord: { spells: e.callRecord.spells, hit: roundTo(e.callRecord.hit, R.probability), meanVsNormalPp: roundStep(e.callRecord.meanVsNormalPp, R.spellMeanPp) },
      placeboHist: [...e.placeboHist],
      placeboRange: [roundTo(lo, 3), roundTo(hi, 3)],
      realtimeVsRevised: { rt: roundTo(e.realtimeVsRevised.rt, 3), rev: roundTo(e.realtimeVsRevised.rev, 3), flag: e.realtimeVsRevised.flag },
      splice: tail ? { tail: tail.tail, overlap: [tail.overlap[0], tail.overlap[1]], corr: tail.corr, teAnnPct: tail.teAnnPct, sensitive: e.spliceSensitive } : null,
      nullMean: roundTo(e.nullMean, 3),
      ctR2: roundTo(e.ctR2, 3),
      cwT: roundTo(e.cwT, 2),
      grade: e.grade,
      ...(e.episodes
        ? {
            episodes: {
              spells: e.episodes.spells,
              hits: e.episodes.hits,
              hitRate: e.episodes.hitRate === null ? null : roundTo(e.episodes.hitRate, R.probability),
              loeoPass: e.episodes.loeoPass,
              lodoPass: e.episodes.lodoPass,
              pass: e.episodes.pass,
            },
          }
        : {}),
      live: {
        months: e.live.months,
        icU: e.live.icU === null ? null : roundTo(e.live.icU, 3),
        callOutcomes: e.live.callOutcomes.map((o) => ({ month: o.month, hit: o.hit, vsNormalPp: roundStep(o.vsNormalPp, R.callOutcomePp) })),
      },
    };
  });

  // Carried forward only from an unblinded record (meta.unblindedAt a date): a
  // blind record's log is rebuilt from METHOD_LOG every run.
  const prev = b.previous.record;
  const variantLog = prev && isDate(prev.meta.unblindedAt) ? prev.variantLog.map((v) => ({ ...v })) : seedVariantLog();
  for (const e of METHOD_LOG) {
    if (variantLog.some((v) => v.change === e.change)) continue;
    variantLog.push({ version: e.version, date: e.date, change: e.change, kSpec: CONFIG.specSearch.kSpec });
  }
  for (const d of ev.demotions) {
    const change = `demotion: ${d.target}: ${d.reason}`;
    if (variantLog.some((v) => v.change === change)) continue;
    variantLog.push({ version: CONFIG.version, date: b.ctx.runDate, change, kSpec: CONFIG.specSearch.kSpec });
  }

  const se = CONFIG.statisticsExamined;
  const triple = (x: readonly [number, number, number]): [number, number, number] => [r1(x[0]), r1(x[1]), r1(x[2])];
  return {
    meta: {
      inputsSha256: b.inputsSha256,
      configSha256: CONFIG_SHA256,
      version: CONFIG.version,
      draws: ev.draws.map((d) => ({ window: [d.window[0], d.window[1]], n: d.n, family: d.family })),
      unblindedAt,
    },
    ladder: ev.ladder.map((l) => ({
      rung: l.rung,
      window: [l.window[0], l.window[1]],
      icU: roundTo(l.icU, 3),
      pct: roundTo(l.pct, 1),
      pPen: roundP(l.pPen),
      pHolm: roundP(l.pHolm),
      icA: roundTo(l.icA, 3),
      icB: roundTo(l.icB, 3),
      pctB: roundTo(l.pctB, 1),
      pass: l.pass,
      nullMean: roundTo(l.nullMean, 3),
      oversize: l.oversize ?? false,
    })),
    targets,
    splices,
    macro: (["rec", "inf"] as const).map((id) => {
      const f = ev.macro[id];
      const run = b.macro.runs[id];
      return {
        id,
        dBrier: roundTo(Number.isFinite(run.dBrier) ? run.dBrier : f.stat, 4),
        pct: roundTo(f.pct, 1),
        pPen: roundP(f.pPen),
        pHolm: roundP(f.pHolm),
        loro: id === "rec" ? b.macro.loro.map((l) => ({ left: l.left, dBrier: roundTo(l.dBrier, 4) })) : [],
        reliability: b.macro.reliability[id].map((r) => ({ bin: r.bin, p: roundTo(r.p, R.probability), freq: roundTo(r.freq, R.probability), n: r.n })),
      };
    }),
    pricing: PRICING_IDS.map((id) => {
      const f = ev.pricing[id];
      const run = b.pricing.runs[id];
      return {
        id,
        icU: roundTo(f.stat, 3),
        pct: roundTo(f.pct, 1),
        pPen: roundP(f.pPen),
        pHolm: roundP(f.pHolm),
        oosRmseDataOnly: Math.max(0, roundTo(run.oosRmse[t], 2)),
        convergenceShare: roundTo(run.convergenceShare, R.probability),
        ...(run.convergenceN === undefined ? {} : { convergenceN: run.convergenceN }),
        ...(run.convergenceHits === undefined ? {} : { convergenceHits: run.convergenceHits }),
        ...gapPctileFields(id, b.pricing.prepared[id], run, t),
      };
    }),
    calibration: b.regimes.calibration.map((c) => ({ axis: c.axis, slope: roundTo(c.slope, 2), bins: c.bins.map((x) => ({ p: roundTo(x.p, R.probability), freq: roundTo(x.freq, R.probability), n: x.n })) })),
    power: ev.power.map((p) => ({ test: p.test, rho: roundTo(p.rho, 3), power: roundTo(p.power, 2) })),
    mde: Object.fromEntries(Object.entries(ev.mde).map(([k, v]) => [k, v === null || !Number.isFinite(v) ? null : roundTo(v, 3)])),
    chance: {
      rawPasses: ev.chance.rawPasses,
      rawExpected: triple(ev.chance.rawExpected),
      watch: ev.chance.watch,
      watchExpected: triple(ev.chance.watchExpected),
      calls: ev.chance.calls,
      callsExpected: triple(ev.chance.callsExpected),
      gateOpenRate: roundTo(ev.chance.gateOpenRate, 3),
    },
    nullSize: publishedNullSize(b.calibration),
    nullSizeMeta: publishedNullSizeMeta(b.calibration),
    oldRuleCalibration: { nominal: 0.0124, placebo: roundTo(ev.oldRule.placebo, 3) },
    statisticsExamined: { oldPage: se.oldPage.total as 1118, pilots: se.pilots.total, v1: se.v1 as 31, total: se.total },
    variantLog,
    dataDepth: b.dataDepth.map((d) => ({ ...d })),
  };
}

// ================================================================ regime-log.json

/** about of a new log. */
export const LOG_ABOUT = "Append-only live record of the regime engine, one entry per official decision month (spec 5.7).";

/**
 * The live-log entry for D (spec 5.7): decisionMonth, loggedAt (generatedAt),
 * configSha256, operativeRungs, names (published memberships at D, largest
 * remainder 2 dp), calls (target, dir, grade, tiltPp12 1 dp), watch targets
 * (TargetEvaluation.isWatch, the one Watch rule; never a call target; none
 * under verdict no-edge), s per target = evaluation.scores at D rounded to
 * live.scoreRounding (the same value as targets[].s; a stale or undefined
 * score is logged as 0, never NaN: the schema's s is finiteNum and a log entry
 * can never be corrected), rec, inf (2 dp; the published macro lines' p).
 */
export function logEntry(b: EngineBundle): RegimeLogEntry {
  const t = calIndex(b.ctx.cal, b.ctx.D);
  const tk = b.takeaways;
  const ps = roundProbs(
    b.regimes.published.map((v) => v[t]),
    R.probability,
  );
  if (!ps) throw new Error(`logEntry: the published memberships at ${b.ctx.D} are undefined or do not sum to 1`);
  const callTargets = new Set<TargetId>(tk.calls.map((c) => c.target));
  const watch = tk.verdict.kind === "no-edge" ? [] : b.evaluation.targets.filter((e) => e.isWatch && !callTargets.has(e.id)).map((e) => e.id);
  const sOf = (id: TargetId, k: number) => {
    const row = tk.targets.find((r) => r.id === id);
    const raw = row ? row.s : b.evaluation.scores[k][t];
    const v = roundStep(raw, CONFIG.live.scoreRounding);
    return Number.isFinite(v) ? v : 0;
  };
  return {
    decisionMonth: b.ctx.D,
    loggedAt: b.generatedAt,
    configSha256: CONFIG_SHA256,
    operativeRungs: [...tk.verdict.operativeRungs],
    names: Object.fromEntries(NAME_IDS.map((id, k) => [id, ps[k]])) as RegimeLogEntry["names"],
    calls: tk.calls.map((c) => ({ target: c.target, dir: c.direction === "overweight" ? 1 : -1, grade: c.grade, tiltPp12: r1(c.tiltPp12) })),
    watch,
    s: Object.fromEntries(TARGET_IDS.map((id, k) => [id, sOf(id, k)])) as RegimeLogEntry["s"],
    rec: roundTo(tk.macro.rec.p, R.probability),
    inf: roundTo(tk.macro.inf.p, R.probability),
  };
}

/**
 * Append the entry when D ≥ live.start, the month is official (not held), the
 * entry is for the official month, the log has no entry for D and D is after
 * the last entry; otherwise return the previous log unchanged (an empty log
 * when there is none). A new log starts with about = LOG_ABOUT. Never mutates
 * the previous log.
 */
export function appendLog(previous: RegimeLog | null, entry: RegimeLogEntry, official: OfficialMonth): RegimeLog {
  const base: RegimeLog = previous ? { about: previous.about, entries: [...previous.entries] } : { about: LOG_ABOUT, entries: [] };
  const D = entry.decisionMonth;
  if (official.held || D !== official.decisionMonth || D < CONFIG.live.start) return base;
  const last = base.entries[base.entries.length - 1];
  if (base.entries.some((e) => e.decisionMonth === D) || (last && last.decisionMonth >= D)) return base;
  base.entries.push(entry);
  return base;
}

/** Throws unless every entry of previous appears unchanged (deep equal) and in place at the start of next. */
export function checkAppendOnly(previous: RegimeLog | null, next: RegimeLog): void {
  if (!previous) return;
  if (next.entries.length < previous.entries.length) throw new Error(`regime-log: ${previous.entries.length - next.entries.length} past entries removed (append-only)`);
  previous.entries.forEach((e, i) => {
    if (!isDeepStrictEqual(e, next.entries[i])) throw new Error(`regime-log: past entry ${i} (${e.decisionMonth}) changed (append-only)`);
  });
}

/**
 * A held month (spec 6.6): the previous regime-now with only meta changed
 * (generatedAt, officialHeld true, staleInputs, nextOfficialUpdate,
 * statisticsExamined); history, record and log are not rewritten. `official`
 * is the held OfficialMonth (its health lists the stale inputs) or, when the
 * inputs could not even be read (R10), the stale list itself.
 */
export function heldNow(previous: RegimeNow, official: OfficialMonth | RegimeNow["meta"]["staleInputs"], meta: { generatedAt: string; nextOfficialUpdate: string }): RegimeNow {
  const out = structuredClone(previous);
  out.meta = {
    ...out.meta,
    generatedAt: meta.generatedAt,
    officialHeld: true,
    staleInputs: Array.isArray(official) ? official.map((s) => ({ ...s })) : staleInputs(official),
    nextOfficialUpdate: meta.nextOfficialUpdate,
    statisticsExamined: CONFIG.statisticsExamined.total,
  };
  return out;
}

// ================================================================ guards

/** Keys that must never appear anywhere in an output object (raw data guard, in addition to the strict schemas). */
export const FORBIDDEN_KEYS: readonly string[] = ["returns", "return", "prices", "price", "close", "adjClose", "levels", "excessReturn", "rawReturns"];

/** Paths ("record.targets.3.foo") of forbidden keys in an object tree. */
export function forbiddenKeys(value: unknown): string[] {
  const bad = new Set(FORBIDDEN_KEYS);
  const out: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, path ? `${path}.${i}` : String(i)));
    else if (v !== null && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const p = path ? `${path}.${k}` : k;
        if (bad.has(k)) out.push(p);
        walk(x, p);
      }
    }
  };
  walk(value, "");
  return out;
}

/** Every array of numbers (nulls allowed, at least one number) of at least minLength entries, with its path. */
function numericArrays(value: unknown, minLength: number): { path: string; values: (number | null)[] }[] {
  const out: { path: string; values: (number | null)[] }[] = [];
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) {
      if (v.length >= minLength && v.every((x) => x === null || typeof x === "number") && v.some((x) => typeof x === "number")) {
        out.push({ path, values: v as (number | null)[] });
        return;
      }
      v.forEach((x, i) => walk(x, `${path}.${i}`));
    } else if (v !== null && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, path ? `${path}.${k}` : k);
    }
  };
  walk(value, "");
  return out;
}

/** Trailing (sum of values[i−k+1..i]) or forward (values[i+1..i+k]) k-month sums; NaN where any month is missing. */
function rollingSums(v: ArrayLike<number>, k: number, forward: boolean): Float64Array {
  const n = v.length;
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const a = forward ? i + 1 : i - k + 1;
    const z = forward ? i + k : i;
    if (a < 0 || z >= n) continue;
    let s = 0;
    let ok = true;
    for (let j = a; j <= z; j++) {
      const x = v[j];
      if (!Number.isFinite(x)) {
        ok = false;
        break;
      }
      s += x;
    }
    if (ok) out[i] = s;
  }
  return out;
}

/** Pearson correlation of the common finite pairs (x[j], y[offset + j]); NaN with fewer than minN pairs or no variance. */
function alignedCorr(x: readonly (number | null)[], y: ArrayLike<number>, offset: number, minN: number): number {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let j = 0; j < x.length; j++) {
    const i = offset + j;
    if (i < 0 || i >= y.length) continue;
    const a = x[j];
    const b = y[i];
    if (a === null || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    n++;
    sx += a;
    sy += b;
    sxx += a * a;
    syy += b * b;
    sxy += a * b;
  }
  if (n < minN) return NaN;
  const cov = sxy - (sx * sy) / n;
  const vx = sxx - (sx * sx) / n;
  const vy = syy - (sy * sy) / n;
  if (!(vx > 1e-12 * Math.max(1, sxx)) || !(vy > 1e-12 * Math.max(1, syy))) return NaN;
  return cov / Math.sqrt(vx * vy);
}

/**
 * The no-leak scan (config output.noLeak): every numeric array of at least
 * minLength entries anywhere in the outputs is compared with each reference
 * series and its 3- and 12-month rolling sums, aligned by month where the
 * array is a history series (else by its last element at D); |corr| ≥
 * maxAbsCorr over ≥ minLength common finite values is a leak. References: the
 * monthly target returns the run used (blind mode: both blinded copies,
 * ReturnsBook.r and rPred; real mode: r, plus the raw legs and cash).
 * Returns only pass/fail and offending paths, never values.
 * (Hardening beyond the spec: the forward 3- and 12-month sums, i.e. realised
 * outcomes, are checked too.)
 */
export function noLeakScan(outs: RegimeOutputs, references: readonly { id: string; start: Month; values: Vec }[]): { pass: boolean; offenders: string[] } {
  const cfg = CONFIG.output.noLeak;
  const D = outs.now.meta.decisionMonth;
  const hMonths = outs.history.months;
  const arrays = numericArrays(outs, cfg.minLength);
  const variants = references.map((ref) => {
    const v: { name: string; values: ArrayLike<number> }[] = [{ name: "monthly", values: ref.values }];
    for (const k of cfg.sums) {
      v.push({ name: `${k}-month sum`, values: rollingSums(ref.values, k, false) });
      v.push({ name: `forward ${k}-month sum`, values: rollingSums(ref.values, k, true) });
    }
    return { ref, v };
  });
  const offenders: string[] = [];
  for (const arr of arrays) {
    const historyAligned = arr.path.startsWith("history.") && arr.values.length === hMonths.length;
    const first = historyAligned ? hMonths[0] : null;
    for (const { ref, v } of variants) {
      const offset = first !== null ? monthDiff(ref.start, first) : monthDiff(ref.start, D) - (arr.values.length - 1);
      for (const x of v) {
        const c = alignedCorr(arr.values, x.values, offset, cfg.minLength);
        if (Number.isFinite(c) && Math.abs(c) >= cfg.maxAbsCorr) offenders.push(`${arr.path} ~ ${ref.id} (${x.name})`);
      }
    }
  }
  return { pass: offenders.length === 0, offenders };
}

/**
 * Validation before any write: zod (REGIME_FILES schemas) for all four;
 * configSha256 = CONFIG_SHA256 in now, record and the new log entries; 11
 * targets; history ends at D, starts at regimes.historyFrom and has every
 * coordinate at D; statisticsExamined matches config; forbiddenKeys empty;
 * noLeakScan passes; the log append-only against the previous log. ok false →
 * the build keeps the previous files and exits 0 with the errors logged (spec
 * 6.6).
 */
export function validateOutputs(outs: RegimeOutputs, previous: PreviousOutputs, references: Parameters<typeof noLeakScan>[1]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const MAX_ISSUES = 20;
  for (const key of ["now", "history", "record", "log"] as const) {
    const res = REGIME_FILES[key].schema.safeParse(outs[key]);
    if (!res.success) {
      const issues = res.error.issues;
      for (const i of issues.slice(0, MAX_ISSUES)) errors.push(`${REGIME_FILES[key].file}: ${i.path.join(".") || "(root)"}: ${i.message}`);
      if (issues.length > MAX_ISSUES) errors.push(`${REGIME_FILES[key].file}: … ${issues.length - MAX_ISSUES} more issues`);
    }
  }
  const { now, history, record, log } = outs;
  const D = now?.meta?.decisionMonth;

  if (now?.meta?.configSha256 !== CONFIG_SHA256) errors.push("regime-now.json: configSha256 differs from the frozen config");
  if (record?.meta?.configSha256 !== CONFIG_SHA256) errors.push("regime-record.json: configSha256 differs from the frozen config");
  const nPrev = previous.log?.entries.length ?? 0;
  (log?.entries ?? []).slice(nPrev).forEach((e) => {
    if (e.configSha256 !== CONFIG_SHA256) errors.push(`regime-log.json: new entry ${e.decisionMonth} has a configSha256 that differs from the frozen config`);
  });
  if (now?.targets?.length !== CONFIG.output.validation.targets) errors.push(`regime-now.json: ${now?.targets?.length} targets, expected ${CONFIG.output.validation.targets}`);
  if (record?.targets?.length !== CONFIG.output.validation.targets) errors.push(`regime-record.json: ${record?.targets?.length} targets, expected ${CONFIG.output.validation.targets}`);

  if (history?.months?.length) {
    if (history.months[0] !== CONFIG.regimes.historyFrom) errors.push(`regime-history.json: starts ${history.months[0]}, expected ${CONFIG.regimes.historyFrom}`);
    const last = history.months[history.months.length - 1];
    if (last !== D) errors.push(`regime-history.json: ends ${last}, expected the decision month ${D}`);
    for (const id of COORD_IDS) {
      const c = history.coords?.[id];
      if (c && c[c.length - 1] === null) errors.push(`regime-history.json: coordinate ${id} is missing at ${last}`);
    }
  }

  const se = CONFIG.statisticsExamined;
  if (now?.meta?.statisticsExamined !== se.total) errors.push(`regime-now.json: statisticsExamined ${now?.meta?.statisticsExamined}, config total ${se.total}`);
  const rse = record?.statisticsExamined;
  if (!rse || rse.oldPage !== se.oldPage.total || rse.pilots !== se.pilots.total || rse.v1 !== se.v1 || rse.total !== se.total) errors.push("regime-record.json: statisticsExamined does not match the config");

  for (const p of forbiddenKeys(outs)) errors.push(`forbidden key at ${p}`);

  if (now?.meta && history?.months) {
    const leak = noLeakScan(outs, references);
    for (const o of leak.offenders) errors.push(`no-leak scan: ${o}`);
  }

  if (log) {
    try {
      checkAppendOnly(previous.log, log);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { ok: errors.length === 0, errors };
}

// ================================================================ file I/O

/** Read the previously written files from dir (null for a missing or invalid file; invalid ones are reported in warnings). */
export function readPrevious(dir: string): { previous: PreviousOutputs; warnings: string[] } {
  const warnings: string[] = [];
  const read = <K extends keyof RegimeOutputs>(key: K): RegimeOutputs[K] | null => {
    const { file, schema } = REGIME_FILES[key];
    const path = join(dir, file);
    if (!existsSync(path)) return null;
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(path, "utf8"));
    } catch (e) {
      warnings.push(`${file}: not valid JSON (${(e as Error).message}); treated as absent`);
      return null;
    }
    const res = schema.safeParse(json);
    if (!res.success) {
      const i = res.error.issues[0];
      warnings.push(`${file}: does not match the schema (${i.path.join(".") || "(root)"}: ${i.message}; ${res.error.issues.length} issues); treated as absent`);
      return null;
    }
    return res.data as RegimeOutputs[K];
  };
  return { previous: { now: read("now"), history: read("history"), record: read("record"), log: read("log") }, warnings };
}

function serialise(key: keyof RegimeOutputs, value: unknown): string {
  return `${key === "history" ? JSON.stringify(value) : JSON.stringify(value, null, 2)}\n`;
}

/** Refuse to replace a log on disk whose entries are not a prefix of the new log (an invalid or edited log is never overwritten). */
function guardLogOnDisk(dir: string, next: RegimeLog): void {
  const path = join(dir, REGIME_FILES.log.file);
  if (!existsSync(path)) return;
  let onDisk: unknown;
  try {
    onDisk = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${REGIME_FILES.log.file} on disk is not valid JSON; refusing to overwrite the append-only log`);
  }
  const entries = (onDisk as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) throw new Error(`${REGIME_FILES.log.file} on disk has no entries array; refusing to overwrite the append-only log`);
  if (entries.length > next.entries.length || entries.some((e, i) => !isDeepStrictEqual(e, JSON.parse(JSON.stringify(next.entries[i])))))
    throw new Error(`${REGIME_FILES.log.file} on disk is not a prefix of the new log; refusing to overwrite the append-only log`);
}

/** Write the files atomically (each to <name>.tmp, then rename): now, record and log with 2-space indentation, history minified, each ending in a newline. Only the files given are written (a held month writes now only). Returns the written paths. */
export function writeOutputsAtomic(outs: Partial<RegimeOutputs>, dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  if (outs.log) guardLogOnDisk(dir, outs.log);
  const staged: [tmp: string, file: string][] = [];
  try {
    for (const key of ["now", "history", "record", "log"] as const) {
      const value = outs[key];
      if (!value) continue;
      const file = join(dir, REGIME_FILES[key].file);
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, serialise(key, value));
      staged.push([tmp, file]);
    }
    for (const [tmp, file] of staged) renameSync(tmp, file);
  } catch (e) {
    for (const [tmp] of staged) {
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
      } catch {
        // best effort
      }
    }
    throw e;
  }
  return staged.map(([, file]) => file);
}

/** validateOutputs, then writeOutputsAtomic only when valid: an invalid set leaves the previous files untouched (spec 6.6). */
export function validateAndWrite(outs: RegimeOutputs, previous: PreviousOutputs, references: Parameters<typeof noLeakScan>[1], dir: string): { ok: boolean; errors: string[]; written: string[] } {
  const v = validateOutputs(outs, previous, references);
  if (!v.ok) return { ...v, written: [] };
  return { ...v, written: writeOutputsAtomic(outs, dir) };
}
