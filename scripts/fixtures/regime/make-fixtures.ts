// Writes synthetic regime-engine output files for building and testing the
// Signals pages before the engine has run on real data (spec 8, step 8):
//
//   scripts/fixtures/regime/{calls,no-call,no-edge}/regime-{now,history,record,log}.json
//
// Everything here is made up. Values come from a fixed linear congruential
// generator (no Math.random), so reruns produce identical files. Only the NBER
// recession dates (public reference dates, used for shading) are real. The
// files carry the current config version and hash (lib/regime/config.ts), the
// engine's test ids, its pre-unblinding variant log (output.seedVariantLog)
// and meta.unblindedAt "synthetic fixture (not unblinded)", never a date.
//
// The three files of a scenario are built in one pass so that every number
// stored in two places agrees (lib/regime/view.ts regimeConsistency() reports
// none): the history's last month is this month's readout (scores, macro
// odds and benchmarks, pricing forecasts and flags), each card's record and
// grade basis come from the record's row for its target, the record's episode
// counts, call record, convergence counts and gap percentiles are counted from
// the stored history, the badges follow the stored Holm p, and card statuses
// follow the walk-forward status in the history. Every file is validated
// against lib/regime/schema.ts before it is written, and the generator throws
// if a scenario contradicts its own grades.
//
// Amendment A9 (calibration oversize): "calls" has one oversize target (SL:
// its record would reach Moderate, but its 1-month test fired more than the
// 7.5% limit on the synthetic nulls, so it is capped at Watch with the flag
// "calibration oversize"); "no-call" has one oversize ladder rung (rung 3,
// valuation: its Holm p would pass, but it cannot pass, so it is not in use);
// "no-edge" has none. The verdict sentences, the Watch basis and the rung
// clause use the engine's own wording (takeaways.operativeClause).
//
//   node --experimental-strip-types scripts/fixtures/regime/make-fixtures.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, CONFIG_SHA256, coordForType, coordObsLags, coordinate, groupLag, placeboDrawCount, regimeName, seriesIds, target as targetCfg } from "../../../lib/regime/config.ts";
import { CALIBRATION_METHOD, GATED_TESTS, H1_P_FLOOR_TEST, LADDER_P_FLOOR_TEST, MODERATE_BAR_TEST, oversizeConsequence, STRONG_BAR_TEST, SYSTEM_GATE_TEST } from "../../../lib/regime/evaluate.ts";
import { operativeClause, oversizeReason, oversizeRungClause } from "../../../lib/regime/takeaways.ts";
import { sha256 } from "../../../lib/regime/hash.ts";
import { BLOCK_IDS, COORD_IDS, COORD_TYPES, NAME_IDS, PRICING_IDS, REGIME_AXES, TARGET_IDS } from "../../../lib/regime/ids.ts";
import { normCdf } from "../../../lib/regime/linalg.ts";
import { addMonths, monthDiff, monthRange } from "../../../lib/regime/months.ts";
import { publishedOversizeRate, roundSig, seedVariantLog } from "../../../lib/regime/output.ts";
import {
  RegimeHistorySchema,
  RegimeLogSchema,
  RegimeNowSchema,
  RegimeRecordSchema,
  type Card,
  type DrawFamilyId,
  type MacroOutcome,
  type PricingRow,
  type RegimeHistory,
  type RegimeLog,
  type RegimeNow,
  type RegimeRecord,
  type RegimeRecordTarget,
  type TargetRow,
  type Trigger,
  type WhyBlock,
  type WhyLine,
} from "../../../lib/regime/schema.ts";
import type { BlockId, CoordId, Grade, Month, NameId, PricingId, TargetId } from "../../../lib/regime/types.ts";

const OUT = dirname(fileURLToPath(import.meta.url));
const START: Month = "1964-01";
const D: Month = "2026-11";
const D1 = addMonths(D, -1);
const MONTHS = monthRange(START, D);
const T = MONTHS.length;
const GENERATED_AT = "2026-12-21T06:00:00.000Z";
/** When the (synthetic) null-size calibration file behind nullSize was written. */
const CALIBRATED_AT = "2026-12-20T22:00:00.000Z";
const EV = CONFIG.evaluation;
const K_SPEC = CONFIG.specSearch.kSpec;

// ---------------------------------------------------------------- deterministic randomness

/** Numerical Recipes LCG on 32 bits; uniform in [0, 1). */
function makeRng(seed: number) {
  let s = seed >>> 0;
  const uniform = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const normal = () => {
    const u1 = uniform() || 1 / 4294967296;
    const u2 = uniform();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  return { uniform, normal };
}
type Rng = ReturnType<typeof makeRng>;

/** A small stable hash of a string, to give each target its own stream. */
const strSeed = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

const r1 = (x: number) => Math.round(x * 10) / 10 + 0;
const r2 = (x: number) => Math.round(x * 100) / 100 + 0;
const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const half = (x: number) => Math.round(x * 2) / 2 + 0;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const idx = (m: Month) => monthDiff(START, m);
const MINUS = "\u2212";
const signedText = (v: number, dp = 1) => `${v > 0 ? "+" : v < 0 && Number(Math.abs(v).toFixed(dp)) !== 0 ? MINUS : ""}${Math.abs(v).toFixed(dp)}`;

/** The engine's p formatting in sentences ("0.07", "< 0.01"). */
const fmtP = (p: number) => (p > 0 && p < 0.005 ? "< 0.01" : p.toFixed(2));

/** "1st", "93rd", "99.8th", "100th" (a decimal takes the suffix of its last digit). */
function ordinal(v: number): string {
  const text = Number.isInteger(v) ? String(v) : v.toFixed(1);
  const n = Number.isInteger(v) ? Math.abs(v) % 100 : Number(text.slice(-1));
  const suffix = Number.isInteger(v) && n >= 11 && n <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${text}${suffix}`;
}

/** Inverse of the standard normal CDF by bisection (accurate to well under the rounding used here). */
function normInv(p: number): number {
  let lo = -8;
  let hi = 8;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Holm step-down adjusted p values, in input order. */
function holm(ps: readonly number[]): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = new Array<number>(m).fill(1);
  let run = 0;
  order.forEach(([p, i], j) => {
    run = Math.max(run, Math.min(1, (m - j) * p));
    out[i] = run;
  });
  return out;
}

/** Benjamini–Hochberg q values, in input order. */
function bhQ(ps: readonly number[]): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = new Array<number>(m).fill(1);
  let run = 1;
  for (let j = m - 1; j >= 0; j--) {
    const [p, i] = order[j];
    run = Math.min(run, Math.min(1, (m / (j + 1)) * p));
    out[i] = run;
  }
  return out;
}

/** AR(1) path with stationary sd `sd`, clipped. */
function ar1(rng: Rng, n: number, phi: number, sd: number, clip = 3): number[] {
  const e = sd * Math.sqrt(1 - phi * phi);
  const out: number[] = [];
  let x = rng.normal() * sd;
  for (let i = 0; i < n; i++) {
    x = phi * x + e * rng.normal();
    out.push(clamp(x, -clip, clip));
  }
  return out;
}

/** Integers summing to 100 (largest remainder), returned as hundredths. */
function toHundredths(p: number[]): number[] {
  const tot = p.reduce((a, b) => a + b, 0);
  const raw = p.map((v) => (100 * v) / tot);
  const fl = raw.map(Math.floor);
  let left = 100 - fl.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - fl[i], i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    fl[i]++;
    left--;
  }
  return fl.map((v) => v / 100);
}

function check(ok: boolean, what: string): void {
  if (!ok) throw new Error(`make-fixtures: ${what}`);
}

// ---------------------------------------------------------------- NBER (real reference dates, USREC = 1 months)

const NBER: [Month, Month][] = [
  ["1970-01", "1970-11"],
  ["1973-12", "1975-03"],
  ["1980-02", "1980-07"],
  ["1981-08", "1982-11"],
  ["1990-08", "1991-03"],
  ["2001-04", "2001-11"],
  ["2008-01", "2009-06"],
  ["2020-03", "2020-04"],
];
const inRecession = (m: Month) => NBER.some(([a, b]) => m >= a && m <= b);
const nearRecession = (m: Month, ahead: number) => NBER.some(([a]) => monthDiff(m, a) > 0 && monthDiff(m, a) <= ahead);

// ---------------------------------------------------------------- scenarios

type ScenarioId = "calls" | "no-call" | "no-edge";
type Scenario = {
  id: ScenarioId;
  seed: number;
  grades: Partial<Record<TargetId, Grade>>;
  /** The score s at D per target. */
  finalS: Record<TargetId, number>;
  /**
   * Scores of the months just before D (oldest first, the last one is D − 1),
   * so the walk-forward status in the history matches each card's status:
   * a "new" card was not carded the month before, an "unchanged" one has been
   * since its month, a dropped call was a call last month.
   */
  lead: Partial<Record<TargetId, number[]>>;
  finalZ: Partial<Record<CoordId, number>>;
  /** Memberships for D−2, D−1, D in NAME_IDS order. */
  names: [number[], number[], number[]];
  inflationP: number;
  operativeRungs: (1 | 2 | 3 | 4)[];
  /** Rank of the observed 1-month statistic among the main family's draws (1 = above every draw) for each Moderate target. */
  moderateRank: Partial<Record<TargetId, number>>;
  /** Watch targets whose watch rests on the 12-month test rather than the 1-month one. */
  watchAt12: TargetId[];
  /** Targets whose 1- and 12-month forecasts disagree in sign today. */
  incoherent: TargetId[];
  /**
   * Past months (1 = D − 1) in which a target's 1- and 12-month forecasts
   * disagreed in sign, which blocks a call (the hysteresis path's coherence
   * gate) and leaves a strong enough score on Watch: how a Moderate target
   * was last month's Watch card before an upgrade.
   */
  incoherentPast: Partial<Record<TargetId, number[]>>;
  /** The inflation readout's penalised placebo p (the badge needs its Holm p ≤ pricing.alpha). */
  inflationPPen: number;
  /**
   * Amendment A9: a target whose 1-month test is oversize in the accepted
   * calibration (rate > maxRejection, 4 dp). Its record reaches `uncapped`
   * (Moderate), but its grade is capped at Watch (`grades` holds the capped
   * grade) and its card carries the flag "calibration oversize".
   */
  oversizeTarget?: { id: TargetId; rate: number; uncapped: Grade };
  /**
   * Amendment A9: a ladder rung that is oversize in the accepted calibration:
   * its Holm p would pass, but it cannot pass, so it is not operative.
   */
  oversizeRung?: { rung: 1 | 2 | 3 | 4; rate: number };
};

const BASE_Z: Record<CoordId, number> = {
  g_lvl: 0.35,
  g_mom: 0.02,
  i_lvl: 0.62,
  i_mom: 0.44,
  p_stance: 0.74,
  p_path: 0.55,
  p_mom: 0.85,
  m_growth: 0.31,
  m_infl: 0.18,
  v_eq: -0.89,
  v_bond: 0.12,
  v_credit: -1.31,
  s_vol: -0.25,
  s_credit: -0.12,
};

const SCENARIOS: Scenario[] = [
  {
    id: "calls",
    seed: 20261101,
    grades: { DUR: "moderate", CD: "moderate", AU: "moderate", IG: "watch", EQ: "watch", SL: "watch", USD: "watch" },
    finalS: { EQ: -0.9, DUR: -1.3, IG: -0.8, HY: -0.3, CD: 1.1, SL: 0.8, CM: 0.4, AU: 0.9, USD: 0.8, INTL: -0.2, EQ_DUR: -0.1 },
    lead: {
      DUR: [-0.2, -0.4],
      CD: [0.3, 0.9, 1.0, 0.8],
      AU: [0.4, 0.9],
      EQ: [-0.85, -0.95],
      IG: [-0.3, -0.5],
      SL: [0.4, 0.8, 0.85],
      USD: [0.2, 0.5],
    },
    finalZ: {},
    names: [
      [0.55, 0.12, 0.15, 0.04, 0.05, 0.02, 0.05, 0.02],
      [0.52, 0.13, 0.17, 0.04, 0.06, 0.02, 0.04, 0.02],
      [0.41, 0.18, 0.22, 0.06, 0.05, 0.02, 0.04, 0.02],
    ],
    inflationP: 0.68,
    operativeRungs: [1, 2, 4],
    // SL's uncapped record reaches Moderate (rank 3 keeps the three calls' q where they were).
    moderateRank: { DUR: 1, CD: 2, AU: 2, SL: 3 },
    watchAt12: ["IG", "USD"],
    incoherent: [],
    incoherentPast: { AU: [1] },
    inflationPPen: 0.024,
    oversizeTarget: { id: "SL", rate: 0.0812, uncapped: "moderate" },
  },
  {
    id: "no-call",
    seed: 20261102,
    grades: { DUR: "moderate", CD: "moderate", EQ: "watch", USD: "watch" },
    finalS: { EQ: -0.8, DUR: -0.4, IG: -0.3, HY: -0.2, CD: 0.6, SL: 0.3, CM: 0.2, AU: 0.4, USD: 0.9, INTL: -0.1, EQ_DUR: -0.1 },
    lead: {
      DUR: [-1.0, -0.9],
      CD: [0.3, 0.4],
      EQ: [-0.4, -0.6],
      USD: [0.5, 0.8, 0.9, 1.0, 0.9],
    },
    finalZ: { g_mom: -0.38, i_mom: 0.21, p_mom: 0.41 },
    names: [
      [0.44, 0.1, 0.33, 0.05, 0.04, 0.01, 0.02, 0.01],
      [0.3, 0.08, 0.52, 0.05, 0.03, 0.01, 0.01, 0.0],
      [0.25, 0.07, 0.56, 0.07, 0.03, 0.01, 0.01, 0.0],
    ],
    inflationP: 0.52,
    operativeRungs: [1],
    moderateRank: { DUR: 1, CD: 1 },
    watchAt12: [],
    incoherent: ["CD"],
    incoherentPast: {},
    inflationPPen: 0.18,
    oversizeRung: { rung: 3, rate: 0.0838 },
  },
  {
    id: "no-edge",
    seed: 20261103,
    grades: {},
    finalS: { EQ: 0.4, DUR: 0.6, IG: 0.2, HY: 0.1, CD: -0.3, SL: -0.5, CM: -0.7, AU: 0.3, USD: -0.2, INTL: 0.5, EQ_DUR: -0.2 },
    lead: {},
    finalZ: { g_mom: -0.42, i_lvl: -0.35, i_mom: -0.51, p_mom: -0.33, s_vol: 0.48 },
    names: [
      [0.24, 0.3, 0.15, 0.17, 0.03, 0.04, 0.03, 0.04],
      [0.22, 0.31, 0.15, 0.18, 0.03, 0.04, 0.03, 0.04],
      [0.21, 0.33, 0.14, 0.18, 0.03, 0.04, 0.03, 0.04],
    ],
    inflationP: 0.35,
    operativeRungs: [],
    moderateRank: {},
    watchAt12: [],
    incoherent: [],
    incoherentPast: {},
    inflationPPen: 0.18,
  },
];

const isGraded = (g: Grade) => g === "moderate" || g === "strong";

/** The grade a target's record reaches before the calibration-oversize cap (amendment A9); the published grade otherwise. */
const uncappedGrade = (sc: Scenario, id: TargetId): Grade => (sc.oversizeTarget?.id === id ? sc.oversizeTarget.uncapped : (sc.grades[id] ?? "none"));

/** The target's oversize rate in the accepted calibration (amendment A9), or null. */
const oversizeRateOf = (sc: Scenario, id: TargetId): number | null => (sc.oversizeTarget?.id === id ? sc.oversizeTarget.rate : null);

/** The card flag of a calibration-oversize target (config calibration.onOversize.flag). */
const OVERSIZE_FLAG = "calibration oversize" as const;
check(EV.calibration.onOversize.flag === OVERSIZE_FLAG, "config calibration.onOversize.flag");

/** The calibration-oversize reason in the engine's own words (takeaways.oversizeReason, behind oversizeLack). */
const oversizeLack = (rate: number, withConsequence: boolean) => oversizeReason(rate, withConsequence);

// ---------------------------------------------------------------- this month's macro odds and pricing readouts (pinned into the history)

function macroBlock(sc: Scenario): { rec: MacroOutcome; inf: MacroOutcome } {
  const rec: MacroOutcome = {
    p: 0.08,
    benchmark: 0.11,
    baseRate: 0.15,
    supported: false,
    dBrier: -0.002,
    pPen: 1,
    loro: false,
    sentence: "Analog onset odds 8%; not shown as a takeaway: they do not beat the yield-curve + Sahm benchmark out of sample",
  };
  const inf: MacroOutcome =
    sc.id !== "no-edge"
      ? { p: 0.64, benchmark: 0.57, baseRate: 0.49, supported: true, dBrier: 0.011, pPen: 0.02, loro: null, sentence: "Core inflation higher in 12 months: 64% (benchmark 57%, base rate 49%)" }
      : {
          p: 0.41,
          benchmark: 0.44,
          baseRate: 0.49,
          supported: false,
          dBrier: 0.001,
          pPen: 0.21,
          loro: null,
          sentence: "Analog odds of higher core inflation 41%; not shown as a takeaway: they do not beat the inflation benchmark out of sample",
        };
  return { rec, inf };
}

/** The data-only forecast's out-of-sample RMSE per readout (native units, made up): the flag bar is flagRmse × this, in the history and in the record. */
const PRICING_RMSE: Record<PricingId, number> = { growth: 0.32, inflation: 0.2, policy: 48 };

type PricingBase = Omit<PricingRow, "badge" | "convergenceShare" | "convergenceN" | "convergenceHits" | "gapPctile" | "gapPctileN">;

function pricingBase(sc: Scenario): PricingBase[] {
  return [
    {
      id: "growth",
      unit: "pp",
      now: 1.1,
      obsMonth: D1,
      marketImplied: -0.4,
      dataOnly: -0.1,
      gap: -0.3,
      flagged: true,
      pPen: 0.41,
      sentence: "Markets imply payroll growth y/y moves from 1.1% to 0.7% by Apr; the data alone imply 1.0%",
    },
    {
      id: "inflation",
      unit: "pp",
      now: 2.8,
      obsMonth: D1,
      marketImplied: -0.2,
      dataOnly: 0.1,
      gap: -0.3,
      flagged: true,
      pPen: sc.inflationPPen,
      sentence: "Markets imply core CPI y/y 2.6% by Apr; data alone 2.9%",
    },
    {
      id: "policy",
      unit: "bp",
      now: 4.1,
      obsMonth: D,
      marketImplied: 25,
      dataOnly: 10,
      gap: 15,
      flagged: false,
      pPen: 0.72,
      sentence: "Markets price +40 bp over 12 months; the reaction function implies +10 bp; data plus markets +25 bp",
    },
  ];
}

// ---------------------------------------------------------------- history

/** Persistence of the made-up scores (a 12-month trend and slow macro state move slowly). */
const SCORE_PHI = 0.96;

const scoreStart = (id: TargetId): Month => {
  const first = id === "EQ_DUR" ? targetCfg("DUR").firstReturnMonth : targetCfg(id).firstReturnMonth;
  const m = addMonths(first, 60);
  return m < START ? START : m;
};

/** Pins the last value of a path and smooths the month before it toward it. */
function pinLast(path: (number | null)[], v: number, round: (x: number) => number): void {
  path[T - 1] = v;
  const a = path[T - 3];
  if (a != null) path[T - 2] = round((a + v) / 2);
}

function buildHistory(sc: Scenario, macro: { rec: MacroOutcome; inf: MacroOutcome }, rows: PricingBase[]): RegimeHistory {
  const rng = makeRng(sc.seed);
  const coords = {} as Record<CoordId, (number | null)[]>;
  for (const id of COORD_IDS) {
    const path = ar1(rng, T, 0.95, 0.9);
    for (let i = 0; i < T; i++) {
      const m = MONTHS[i];
      let v = path[i];
      if (inRecession(m)) {
        if (id === "g_lvl" || id === "g_mom" || id === "m_growth") v -= 1.6;
        if (id === "s_vol" || id === "s_credit") v += 1.4;
        if (id === "v_credit") v += 0.8;
      } else if (nearRecession(m, 12) && (id === "p_stance" || id === "p_mom")) {
        v += 0.7;
      }
      path[i] = clamp(v, -3, 3);
    }
    path[T - 1] = sc.finalZ[id] ?? BASE_Z[id];
    path[T - 2] = (path[T - 3] + path[T - 1]) / 2;
    coords[id] = MONTHS.map((m, i) => (m < coordinate(id).firstStateMonth ? null : r2(path[i])));
  }

  const memberships = (perturb: number) => {
    const out = {} as Record<NameId, number[]>;
    for (const n of NAME_IDS) out[n] = [];
    for (let i = 0; i < T; i++) {
      const ax = (id: CoordId) => (coords[id][i] ?? 0) + perturb * rng.normal();
      const pl = normCdf(ax("g_lvl") / 0.6);
      const pm = normCdf(ax("g_mom") / 0.6);
      const ph = normCdf(ax("i_lvl") / 0.6);
      const raw = NAME_IDS.map((n) => {
        const nm = regimeName(n);
        const phase = CONFIG.regimes.phases.find((p) => p.id === nm.phase)!;
        const a = phase.level > 0 ? pl : 1 - pl;
        const b = phase.momentum > 0 ? pm : 1 - pm;
        const c = nm.inflation === "hot" ? ph : 1 - ph;
        return a * b * c;
      });
      const h = toHundredths(raw);
      NAME_IDS.forEach((n, k) => out[n].push(h[k]));
    }
    return out;
  };
  const names = memberships(0);
  const namesHindsight = memberships(0.25);
  for (let k = 0; k < 3; k++) {
    NAME_IDS.forEach((n, j) => {
      names[n][T - 3 + k] = sc.names[k][j];
    });
  }

  // Scores (s, 1 dp) and the walk-forward status under this version's rules applied in the past (engine evaluate.walkForwardStatus):
  // "C" when the grade is Moderate or Strong and the hysteresis path calls; "W" when not "C", the grade is not "none" and
  // |s| ≥ watch.absSMin; all "" when no rung is operative (the system gate fails).
  const scores = {} as Record<TargetId, (number | null)[]>;
  const status = {} as Record<TargetId, ("C" | "W" | "")[]>;
  for (const id of TARGET_IDS) {
    // The walk-forward status reads the capped grade (amendment A9); the episode condition is the uncapped record's.
    const grade = sc.grades[id] ?? "none";
    const recordGrade = uncappedGrade(sc, id);
    const start = scoreStart(id);
    const inf = targetCfg(id).inferenceStart;
    const todaySign = Math.sign(sc.finalS[id]);
    // A graded target (its record, before any cap) needs at least minSpells strong-score spells with today's sign in its
    // h = 1 window (the episode condition): redraw its own made-up path until it has them.
    for (let attempt = 0; ; attempt++) {
      const own = makeRng(sc.seed ^ strSeed(id) ^ Math.imul(attempt + 1, 0x9e3779b1));
      const path = ar1(own, T, SCORE_PHI, 1);
      const lead = sc.lead[id] ?? [];
      lead.forEach((v, k) => {
        path[T - 1 - lead.length + k] = v;
      });
      path[T - 1] = sc.finalS[id];
      if (!lead.length) path[T - 2] = (path[T - 3] + path[T - 1]) / 2;
      scores[id] = MONTHS.map((m, i) => (m < start ? null : r1(path[i])));
      if (!isGraded(recordGrade)) break;
      const n = spellRuns(scores[id], idx(inf), T - 2).filter((r) => r[2] === todaySign).length;
      if (n >= EV.episodes.minSpells + 1) break;
      check(attempt < 200, `${sc.id} ${id}: no made-up path with enough spells`);
    }
    let prev = false;
    status[id] = MONTHS.map((m, i) => {
      const s = scores[id][i];
      if (s === null || m < inf || sc.operativeRungs.length === 0) {
        prev = false;
        return "";
      }
      const a = Math.abs(s);
      if (isGraded(grade)) {
        const incoherent = (sc.incoherentPast[id] ?? []).includes(T - 1 - i);
        prev = !incoherent && (a >= CONFIG.calls.enter || (prev && a >= CONFIG.calls.hysteresis));
        if (prev) return "C";
      } else prev = false;
      return grade !== "none" && a >= EV.grades.watch.absSMin ? "W" : "";
    });
  }

  const analogFrom = CONFIG.analog.firstWindowMonth;
  const rec: (number | null)[] = MONTHS.map((m, i) => {
    if (m < analogFrom) return null;
    const g = coords.g_mom[i] ?? 0;
    return r2(clamp(1 / (1 + Math.exp(2.2 + 0.9 * g - (nearRecession(m, 12) ? 0.9 : 0) + 0.3 * rng.normal())), 0.01, 0.95));
  });
  const inf: (number | null)[] = MONTHS.map((m, i) => (m < analogFrom ? null : r2(clamp(1 / (1 + Math.exp(-0.9 * (coords.i_mom[i] ?? 0) + 0.3 * rng.normal())), 0.03, 0.97))));
  // Benchmarks: smoother versions of the same made-up drivers.
  const recBenchmark: (number | null)[] = MONTHS.map((m, i) =>
    m < analogFrom ? null : r2(clamp(1 / (1 + Math.exp(2.0 + 0.6 * (coords.m_growth[i] ?? 0) - (nearRecession(m, 12) ? 0.6 : 0))), 0.02, 0.9)),
  );
  const infBenchmark: (number | null)[] = MONTHS.map((m, i) =>
    m < analogFrom ? null : r2(clamp(1 / (1 + Math.exp(-0.6 * (coords.i_mom[i] ?? 0) - 0.3 * (coords.i_lvl[i] ?? 0))), 0.05, 0.95)),
  );
  // This month's odds are the history's last point.
  pinLast(rec, macro.rec.p, r2);
  pinLast(recBenchmark, macro.rec.benchmark, r2);
  pinLast(inf, macro.inf.p, r2);
  pinLast(infBenchmark, macro.inf.benchmark, r2);

  const pricing = {} as RegimeHistory["pricing"];
  for (const id of PRICING_IDS) {
    const row = CONFIG.pricing.rows.find((r) => r.id === id)!;
    const now = rows.find((r) => r.id === id)!;
    const scale = id === "policy" ? 120 : id === "growth" ? 0.8 : 0.5;
    const actual = ar1(rng, T, 0.8, scale, 1e9);
    const lastKnown = T - 1 - row.outcome.knownLag;
    const fromI = idx(CONFIG.pricing.start);
    const round = (x: number) => (id === "policy" ? Math.round(x) : r2(x));
    const dataOnly = actual.map((a) => 0.5 * a + 0.35 * scale * rng.normal());
    const marketImplied = dataOnly.map((d, i) => d + 0.12 * (actual[i] - d) + 0.2 * scale * rng.normal());
    const mi: (number | null)[] = marketImplied.map((v, i) => (i < fromI ? null : round(v)));
    const dOnly: (number | null)[] = dataOnly.map((v, i) => (i < fromI ? null : round(v)));
    // The forecasts made in the decision month are this month's readout.
    pinLast(mi, now.marketImplied, round);
    pinLast(dOnly, now.dataOnly, round);
    // Flag rule of spec 4.9 with the record's data-only RMSE: |gap| ≥ flagRmse × RMSE.
    const bar = CONFIG.pricing.flagRmse * PRICING_RMSE[id];
    const flagged = mi.map((v, i) => v !== null && dOnly[i] !== null && Math.abs(v - (dOnly[i] as number)) >= bar - 1e-9);
    check(flagged[T - 1] === now.flagged, `${sc.id} ${id}: the readout's flag disagrees with the flag rule`);
    pricing[id] = {
      marketImplied: mi,
      dataOnly: dOnly,
      actual: actual.map((v, i) => (i < fromI || i > lastKnown ? null : round(v))),
      flagged,
    };
  }

  return { months: MONTHS, coords, names, namesHindsight, scores, status, rec, inf, recBenchmark, infBenchmark, pricing, nber: NBER };
}

/**
 * The readout's counts from the stored history (engine pricing.convergenceStats
 * and gapPercentile): flagged months with a published outcome, how many of
 * them the data then moved toward markets, and where today's |gap| sits among
 * the past months' |gaps|.
 */
function pricingCounts(h: RegimeHistory, id: PricingId): { convergenceShare: number; convergenceN: number; convergenceHits: number; gapPctile: number | null; gapPctileN: number } {
  const p = h.pricing[id];
  const gap = (i: number) => (p.marketImplied[i] != null && p.dataOnly[i] != null ? (p.marketImplied[i] as number) - (p.dataOnly[i] as number) : NaN);
  let n = 0;
  let hits = 0;
  for (let i = 0; i < T; i++) {
    if (!p.flagged[i] || p.actual[i] == null) continue;
    const g = gap(i);
    if (!Number.isFinite(g)) continue;
    n++;
    if (g !== 0 && Math.sign((p.actual[i] as number) - (p.dataOnly[i] as number)) === Math.sign(g)) hits++;
  }
  const now = Math.abs(gap(T - 1));
  let past = 0;
  let below = 0;
  for (let i = idx(CONFIG.pricing.start); i < T - 1; i++) {
    const g = gap(i);
    if (!Number.isFinite(g)) continue;
    past++;
    if (Math.abs(g) < now - 1e-9) below++;
  }
  return { convergenceShare: n ? r2(hits / n) : 0, convergenceN: n, convergenceHits: hits, gapPctile: Number.isFinite(now) && past ? r1((100 * below) / past) : null, gapPctileN: past };
}

// ---------------------------------------------------------------- the record's per-target rows (built first: cards quote them)

const mainWindow: [Month, Month] = [EV.windows.ladder.start, addMonths(D, -EV.windows.ladder.endLag)];
const N_MAIN = placeboDrawCount(monthDiff(mainWindow[0], mainWindow[1]) + 1, "main");

/** The calibration's forced operative sets as the file labels them (regime-calibrate.FORCED_SETS, setLabel). */
const FORCED_SET_LABELS = ["1", "2", "3", "4", "1+2+3+4"] as const;

/**
 * Strong-score spells over [from, to] (spec 5.5; engine score.episodeSpells): strong months (|s| ≥ absS) of one sign
 * separated by at most mergeGap other months, with no strong month of the other sign between, kept when they number
 * at least minLength. [first, last, sign].
 */
function spellRuns(scores: readonly (number | null)[], from: number, to: number): [number, number, 1 | -1][] {
  const ep = EV.episodes;
  const runs: [number, number, 1 | -1, number][] = [];
  for (let i = from; i <= to; i++) {
    const s = scores[i];
    if (s === null || Math.abs(s) < ep.absS) continue;
    const sign = s > 0 ? 1 : -1;
    const last = runs[runs.length - 1];
    if (last && last[2] === sign && i - last[1] - 1 <= ep.mergeGap) {
      last[1] = i;
      last[3]++;
    } else runs.push([i, i, sign, 1]);
  }
  return runs.filter((r) => r[3] >= ep.minLength).map(([a, b, sign]) => [a, b, sign]);
}

const TAILS: Partial<Record<TargetId, string>> = {
  EQ: "SPY − cash",
  IG: "LQD − 8.5y par bond",
  CD: "mean(XLY, XLI, XLK) − mean(XLP, XLU, XLV)",
  SL: "IWM − IVV",
  CM: "DBC − cash",
  AU: "GLD − cash",
  INTL: "EFA − SPY",
};

function placeboHist(n: number, shift: number): number[] {
  const w = Array.from({ length: 20 }, (_, k) => Math.exp(-0.5 * ((k - 9.5 - shift) / 3.2) ** 2));
  const tot = w.reduce((a, b) => a + b, 0);
  const counts = w.map((v) => Math.floor((v / tot) * n));
  counts[10] += n - counts.reduce((a, b) => a + b, 0);
  return counts;
}

/** IC_u at a placebo percentile, against a null with sd about 0.024 (h = 1) or 0.03 (h = 12). */
const icAt = (pct: number, sd: number) => r3(sd * normInv(clamp(pct, 0.1, 99.9) / 100));

function recordTargets(sc: Scenario, h: RegimeHistory): RegimeRecordTarget[] {
  const degenerate = sc.operativeRungs.length === 0;
  const lastEval = idx(D1);
  const known12 = idx(addMonths(D, -12));

  // First pass: the 1-month p values, so q (BH over the 11 targets) can be set from them.
  // The statistics follow the uncapped record (amendment A9: an oversize target's record can reach Moderate); the stored grade is the capped one.
  const raw = TARGET_IDS.map((id) => {
    const rng = makeRng(sc.seed ^ strSeed(id));
    const grade = sc.grades[id] ?? "none";
    const recordGrade = uncappedGrade(sc, id);
    check(recordGrade === grade || (isGraded(recordGrade) && grade === "watch"), `${sc.id} ${id}: the oversize cap leaves ${recordGrade} at Watch`);
    let pct1: number;
    let pct12: number;
    let pRaw: number;
    if (isGraded(recordGrade)) {
      const k = sc.moderateRank[id] ?? 1;
      pRaw = k / (N_MAIN + 1);
      pct1 = r1((100 * (N_MAIN - (k - 1))) / N_MAIN);
      pct12 = r1(84 + 10 * rng.uniform());
    } else if (grade === "watch") {
      const at12 = sc.watchAt12.includes(id);
      pct1 = at12 ? r1(78 + 10 * rng.uniform()) : r1(90.5 + 4 * rng.uniform());
      pct12 = at12 ? r1(90.5 + 4 * rng.uniform()) : r1(55 + 24 * rng.uniform());
      pRaw = Math.max(1 / (N_MAIN + 1), 1 - pct1 / 100);
    } else {
      pct1 = r1(12 + 70 * rng.uniform());
      pct12 = r1(10 + 68 * rng.uniform());
      pRaw = 1 - pct1 / 100;
    }
    return { id, rng, grade, recordGrade, pct1, pct12, pRaw, pPen: Math.min(1, K_SPEC * pRaw) };
  });
  // A9-STAT-1, as evaluate.runMainFamily: the other targets' BH sees an oversize target as p = 1; it keeps its own q.
  const overId = sc.oversizeTarget?.id ?? null;
  const qOwn = bhQ(raw.map((r) => r.pPen));
  const qMasked = bhQ(raw.map((r) => (r.id === overId ? 1 : r.pPen)));
  const q = raw.map((r, a) => (r.id === overId ? qOwn[a] : qMasked[a]));

  return raw.map(({ id, rng, grade, recordGrade, pct1, pct12, pRaw, pPen }, a) => {
    const t = targetCfg(id);
    const splice = t.splices.length
      ? (() => {
          const sp = t.splices[t.splices.length - 1];
          return {
            tail: TAILS[id] ?? "tail",
            overlap: [sp.overlap[0], sp.overlap[1] === "sourceEnd" ? D1 : sp.overlap[1]] as [Month, Month],
            corr: r3(Math.min(0.995, sp.minCorr + 0.03 + 0.02 * rng.uniform())),
            teAnnPct: r1(0.8 + 3 * rng.uniform()),
            sensitive: false,
          };
        })()
      : null;
    const live = { months: 0, icU: null, callOutcomes: [] };
    if (degenerate) {
      // No rung operative: the forecast is zero in the observed run and in every draw (the per-target null holds the
      // observed operative set fixed), so every statistic is undefined: p 1, percentile 0, no spell, no call, no draw
      // in the histogram (engine evaluate with an empty operative set; spec 5.5).
      return {
        id,
        start: t.inferenceStart,
        h1: { icU: 0, pct: 0, pWY: 1, pPen: 1, q: 1 },
        h12: { icU: 0, pct: 0 },
        icA: 0,
        icB: 0,
        decades: [],
        lodo: false,
        loeo: false,
        spells: [],
        callRecord: { spells: 0, hit: 0, meanVsNormalPp: 0 },
        placeboHist: new Array<number>(20).fill(0),
        placeboRange: [-0.001, 0.001] as [number, number],
        realtimeVsRevised: { rt: 0, rev: 0, flag: false },
        splice,
        nullMean: 0,
        ctR2: 0,
        cwT: 0,
        grade: "none" as Grade,
        episodes: { spells: 0, hits: 0, hitRate: null, loeoPass: false, lodoPass: false, pass: false },
        live,
      };
    }

    const graded = isGraded(recordGrade);
    const watch = recordGrade === "watch";
    if (graded) check(q[a] <= EV.grades.moderate.qBHPenMax, `${sc.id} ${id}: a ${recordGrade} record needs q ≤ ${EV.grades.moderate.qBHPenMax} (q ${r3(q[a])})`);
    const icU1 = icAt(pct1, 0.024);
    const icU12 = icAt(pct12, 0.03);
    const u = () => rng.uniform();
    const icA = graded ? r3(icU1 * (0.7 + 0.6 * u())) : watch ? r3(icU1 * (0.5 + u())) : r3(0.03 * (u() - 0.5));
    const icB = graded ? r3(icU1 * (0.6 + 0.6 * u())) : watch ? r3(icU1 * (u() - 0.2)) : r3(0.03 * (u() - 0.5));
    const decades = EV.episodes.lodoDecades
      .filter((d) => Number(d.slice(0, 4)) + 9 >= Number(t.inferenceStart.slice(0, 4)))
      .map((decade) => ({ decade, icU: graded ? r3(icU1 * (0.3 + 1.2 * u())) : watch ? r3(icU1 * (1.6 * u() - 0.3)) : r3(0.06 * (u() - 0.5)) }));
    const lodo = graded ? true : watch ? u() < 0.5 : icU1 > 0 && u() < 0.3;
    const loeo = graded ? true : watch ? u() < 0.6 : false;

    // Strong-score spells over the h = 1 window, each right (mean outcome with the spell's sign) or not.
    const sToday = h.scores[id][T - 1] as number;
    const todaySign = sToday > 0 ? 1 : sToday < 0 ? -1 : 0;
    const runs = spellRuns(h.scores[id], idx(t.inferenceStart), lastEval);
    const right = runs.map(([, , sign]) => u() < (graded && sign === todaySign ? 0.74 : 0.55));
    if (graded) {
      // A Moderate grade needs at least minHitRate of today's-sign spells right: make it so, earliest misses first.
      const today = runs.map((r, k) => (r[2] === todaySign ? k : -1)).filter((k) => k >= 0);
      for (const k of today) {
        if (today.filter((j) => right[j]).length / today.length >= EV.episodes.minHitRate) break;
        right[k] = true;
      }
    }
    const spells = runs.map(([s0, s1, sign], k) => {
      const meanYSign = (right[k] ? sign : -sign) as 1 | -1;
      return { start: MONTHS[s0], end: MONTHS[s1], sign, meanYSign, meanVsNormalPp: half(meanYSign * (0.5 + 4 * u())) || half(meanYSign * 0.5) };
    });
    const todaySpells = spells.filter((s) => s.sign === todaySign);
    const hits = todaySpells.filter((s) => s.meanYSign === s.sign).length;
    const hitRate = todaySpells.length ? r2(hits / todaySpells.length) : null;
    const pass = todaySpells.length >= EV.episodes.minSpells && (hitRate ?? 0) >= EV.episodes.minHitRate && (!EV.episodes.loeo || loeo) && lodo;
    if (graded) check(pass, `${sc.id} ${id}'s record is graded ${recordGrade} but fails the episode condition (${todaySpells.length} spells, ${hits} right)`);

    // Call record (engine score.callRecord): runs of walk-forward "C" months in one direction (gaps ≤ mergeGap merged)
    // with a known 12-month outcome; a run is right when its mean outcome beat the normal in the call's direction.
    const callRuns: { dir: 1 | -1; last: number }[] = [];
    for (let i = idx(t.inferenceStart); i <= known12; i++) {
      if (h.status[id][i] !== "C") continue;
      const dir = ((h.scores[id][i] as number) < 0 ? -1 : 1) as 1 | -1;
      const cur = callRuns[callRuns.length - 1];
      if (cur && cur.dir === dir && i - cur.last - 1 <= EV.episodes.mergeGap) cur.last = i;
      else callRuns.push({ dir, last: i });
    }
    // dir·vs per call spell (positive when the call was right); the record's mean is in today's direction (engine score.callRecord).
    const vs = callRuns.map(() => (u() < 0.68 ? 1 : -1) * (0.5 + 4 * u()));
    const callHits = vs.filter((v) => v > 0).length;
    const dirNow = sToday < 0 ? -1 : 1;
    const callRecord = { spells: vs.length, hit: vs.length ? r2(callHits / vs.length) : 0, meanVsNormalPp: vs.length ? half((dirNow * vs.reduce((s, v) => s + v, 0)) / vs.length) : 0 };

    const revDependent = sc.id === "calls" && id === "CD";
    return {
      id,
      start: t.inferenceStart,
      h1: { icU: icU1, pct: pct1, pWY: r3(Math.min(1, K_SPEC * (1 - (1 - pRaw) ** TARGET_IDS.length))), pPen: r3(pPen), q: r3(q[a]) },
      h12: { icU: icU12, pct: pct12 },
      icA,
      icB,
      decades,
      lodo,
      loeo,
      spells,
      callRecord,
      placeboHist: placeboHist(N_MAIN, 0),
      placeboRange: [-0.08, 0.08] as [number, number],
      realtimeVsRevised: revDependent
        ? { rt: r3(icU1 * 0.4), rev: r3(icU1 * 1.05), flag: true }
        : { rt: r3(icU1 * (0.85 + 0.1 * u())), rev: r3(icU1 * (0.95 + 0.1 * u())), flag: false },
      splice,
      nullMean: r3(0.002 * (u() - 0.5)),
      ctR2: graded ? r3(0.002 + 0.004 * u()) : watch ? r3(0.002 * u() - 0.001) : r3(-0.003 * u()),
      cwT: graded ? r2(1.9 + 0.8 * u()) : watch ? r2(0.8 + 0.9 * u()) : r2(1.4 * (u() - 0.4)),
      grade,
      episodes: { spells: todaySpells.length, hits, hitRate, loeoPass: loeo, lodoPass: lodo, pass },
      live,
    };
  });
}

// ---------------------------------------------------------------- now: helpers

const obsMonthsFor = (id: CoordId): Month[] => coordObsLags(id).map((lag) => addMonths(D, -lag));
const mainObsMonth = (id: CoordId): Month => addMonths(D, -coordinate(id).members[0].inputs[0].obsLag);

function headline(target: TargetId, dir: "overweight" | "underweight"): string {
  const t = targetCfg(target);
  return `${dir === "overweight" ? "Overweight" : "Underweight"} ${t.label} vs ${t.vs}, next 12 months`;
}

const why = (block: WhyBlock, chip: string, coord: WhyLine["coord"], native: string, pp: number, obsMonth: Month = D): WhyLine => ({ block, chip, coord, native, obsMonth, pp });

/**
 * The grade basis as the engine writes it (takeaways.basisFor), from the
 * record's row: the card and the record cannot disagree. A Watch card whose
 * uncapped record clears the false-discovery bar but is capped by the
 * calibration (amendment A9; oversizeRate) gives the oversize reason instead
 * of the missed bar.
 */
function basisOf(kind: "call" | "watch", ev: RegimeRecordTarget, oversizeRate: number | null = null): string {
  if (kind === "call") {
    const p = ev.grade === "strong" ? `family-wise p ${fmtP(ev.h1.pWY)} after search penalty` : `q ${fmtP(ev.h1.q)} after search penalty`;
    const n = ev.callRecord.spells;
    const right = Math.round(ev.callRecord.hit * n);
    const agrees = ev.h12.pct >= EV.grades.moderate.h12PctMin ? "agrees" : "disagrees";
    const parts = [`placebo ${ordinal(ev.h1.pct)}, ${p}`, `${right} of ${n} strong-score spells right since ${ev.start.slice(0, 4)}`, `12-month test ${agrees} (${ordinal(ev.h12.pct)})`];
    if (ev.realtimeVsRevised.flag) parts.push(EV.integrity.revisionDependence.flag);
    return parts.join(" · ");
  }
  const w = EV.grades.watch;
  const atH1 = ev.h1.pct >= w.pctMin || !(ev.h12.pct >= w.pctMin);
  const head = `placebo ${ordinal(atH1 ? ev.h1.pct : ev.h12.pct)} at h = ${atH1 ? 1 : 12}, ${w.label}`;
  if (oversizeRate !== null && ev.h1.q <= EV.grades.moderate.qBHPenMax) return `${head}: ${oversizeLack(oversizeRate, false)}`;
  check(!(ev.h1.q <= EV.grades.moderate.qBHPenMax), `${ev.id}: a Watch card that clears the q bar needs its other lack in the basis`);
  return `${head}: misses the family-wise bar (q ${fmtP(ev.h1.q)} after search penalty)`;
}

/** What a target lacks for a call, in the engine's words (takeaways.lacksFor): the Moderate requirements when the uncapped record falls short, then the calibration-oversize cap (amendment A9), then the call conditions. */
function lacksOf(sc: Scenario, ev: RegimeRecordTarget, s: number, wasCall: boolean): string[] {
  const out: string[] = [];
  const mod = EV.grades.moderate;
  const ep = EV.episodes;
  const split = EV.windows.subPeriodSplit.slice(0, 4);
  if (!isGraded(uncappedGrade(sc, ev.id))) {
    if (!(ev.h1.q <= mod.qBHPenMax)) out.push(`q ${fmtP(ev.h1.q)} after search penalty, above ${mod.qBHPenMax.toFixed(2)}`);
    if (!(ev.h12.pct >= mod.h12PctMin)) out.push(`12-month test ${ordinal(ev.h12.pct)}, below ${ordinal(mod.h12PctMin)}`);
    if (!(ev.icA > 0)) out.push(`IC before ${split} ${signedText(ev.icA, 3)}, not positive`);
    if (!(ev.icB > 0)) out.push(`IC since ${split} ${signedText(ev.icB, 3)}, not positive`);
    const e = ev.episodes!;
    if (e.spells < ep.minSpells) out.push(`${e.spells} strong-score spells with today's sign, below ${ep.minSpells}`);
    if (e.spells > 0 && e.hits / e.spells < ep.minHitRate) out.push(`${e.hits} of ${e.spells} spells right, below ${ep.minHitRate}`);
    if (!ev.loeo) out.push("IC not positive with one episode left out");
    if (!ev.lodo) out.push("IC not positive with one decade left out");
  }
  const over = oversizeRateOf(sc, ev.id);
  if (over !== null) out.push(oversizeLack(over, true));
  const bar = wasCall ? CONFIG.calls.hysteresis : CONFIG.calls.enter;
  if (!(Math.abs(s) >= bar)) out.push(`strength ${Math.abs(s).toFixed(1)}, below ${bar}`);
  if (sc.incoherent.includes(ev.id)) out.push("1-month and 12-month forecasts disagree in sign");
  return out;
}

type CardSpec = {
  target: TargetId;
  kind: "call" | "watch";
  tilt: number;
  range: [number, number] | null;
  rangeSpells: number;
  status: Card["status"];
  volAnnPct: number;
  why: WhyLine[];
  regimeContext: Card["regimeContext"];
  conflicts: string[];
  triggers: Trigger[];
};

const NORMALS: Record<TargetId, number> = { EQ: 6.3, DUR: 1.4, IG: 0.5, HY: 1.2, CD: 0.4, SL: 0.2, CM: 2.1, AU: 1.0, USD: -0.3, INTL: -0.8, EQ_DUR: 4.9 };

/** A card from its spec and the record's row; oversizeRate (amendment A9) caps it at Watch with the flag "calibration oversize". */
function card(c: CardSpec, ev: RegimeRecordTarget, oversizeRate: number | null = null): Card {
  const grade = c.kind === "watch" ? "watch" : ev.grade;
  check(c.kind === "watch" ? ev.grade === "watch" : isGraded(ev.grade), `${c.target}: a ${c.kind} card needs a matching grade in the record`);
  check(oversizeRate === null || c.kind === "watch", `${c.target}: an oversize target is capped at Watch, so it cannot be a call card`);
  const units = c.kind === "watch" ? 0 : grade === "strong" ? 1 : 0.5;
  return {
    target: c.target,
    kind: c.kind,
    headline: headline(c.target, c.tilt >= 0 ? "overweight" : "underweight"),
    direction: c.tilt >= 0 ? "overweight" : "underweight",
    tiltPp12: c.tilt,
    normalPp12: NORMALS[c.target],
    range80: c.range,
    rangeSpells: c.rangeSpells,
    grade,
    basis: basisOf(c.kind, ev, oversizeRate),
    status: c.status,
    size: { units, activeWeightPct: r1((units * CONFIG.calls.riskUnit.trackingErrorPct * 100) / c.volAnnPct) },
    why: c.why,
    regimeContext: c.regimeContext,
    conflicts: c.conflicts,
    triggers: c.triggers,
    record: { ...ev.callRecord, liveMonths: 0, liveIcU: null },
    flags: [...(ev.realtimeVsRevised.flag ? (["revision-dependent"] as const) : []), ...(oversizeRate !== null ? ([OVERSIZE_FLAG] as const) : [])],
  };
}

const T_CORE_MOM: Trigger = {
  coord: "i_mom",
  now: "core CPI y/y +0.4 pp over 12 months (Oct)",
  threshold: "core CPI y/y momentum turns −0.3 pp",
  effect: "flip",
  nextRelease: "2027-01-13",
};
const T_ONE_YEAR: Trigger = {
  coord: "p_mom",
  now: "1y yield +0.9 pp over 12 months (Nov)",
  threshold: "1y yield falls 0.6 pp by month-end (→ neutral)",
  effect: "drop",
  nextRelease: "month-end",
};

// ---------------------------------------------------------------- now: cards per scenario

function callsCards(sc: Scenario, evOf: (id: TargetId) => RegimeRecordTarget): { calls: Card[]; watch: Card[] } {
  const calls = [
    card(
      {
        target: "DUR",
        kind: "call",
        tilt: -1.8,
        range: [-6.1, 3.0],
        rangeSpells: 14,
        status: { kind: "new", since: D },
        volAnnPct: 7,
        why: [
          why("trend", "Trend · falling", "TR", "12-month excess return −3.1% (z −0.6)", -0.7),
          why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.5),
          why("inflation", "Inflation · heating", "i_mom", "core CPI y/y +0.4 pp over 12 months", -0.4, D1),
          why("growth", "Growth · flat", "g_mom", "payrolls y/y −0.1 pp over 12 months", 0.1, D1),
        ],
        regimeContext: [
          { name: "overheating", pp: -0.3 },
          { name: "late_cycle", pp: -0.1 },
          { name: "reflation", pp: 0.1 },
        ],
        conflicts: ["Agrees: priced path, pricing hikes (+40 bp)", "Conflicts: markets price cooler inflation than the data (−0.3 pp)", "Neutral: bonds fair (real yield z +0.1)"],
        triggers: [T_ONE_YEAR, T_CORE_MOM],
      },
      evOf("DUR"),
    ),
    card(
      {
        target: "CD",
        kind: "call",
        tilt: 2.2,
        range: [-3.5, 7.9],
        rangeSpells: 11,
        status: { kind: "unchanged", since: "2026-08" },
        volAnnPct: 9,
        why: [
          why("trend", "Trend · rising", "TR", "12-month return +6.2% (z +0.9)", 0.9),
          why("growth", "Growth · improving", "g_mom", "IP y/y +0.4 pp over 12 months", 0.6, D1),
          why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.3),
        ],
        regimeContext: [
          { name: "overheating", pp: 0.7 },
          { name: "goldilocks", pp: 0.3 },
        ],
        conflicts: ["Agrees: markets price firmer growth than the data (+0.2 pp)", "Neutral: recession odds 8% (context, not supported)"],
        triggers: [
          { coord: "TR", now: "12-month return +6.2%", threshold: "12-month return falls below +1.0% by month-end", effect: "drop", nextRelease: "month-end" },
          { coord: "g_mom", now: "IP y/y +0.4 pp over 12 months (Oct)", threshold: "IP y/y momentum turns −0.5 pp", effect: "flip", nextRelease: "next release" },
        ],
      },
      evOf("CD"),
    ),
    card(
      {
        target: "AU",
        kind: "call",
        tilt: 3.1,
        range: [-8.2, 14.6],
        rangeSpells: 9,
        status: { kind: "upgraded", since: D },
        volAnnPct: 15,
        why: [
          why("trend", "Trend · rising", "TR", "12-month excess return +14.8% (z +1.1)", 1.4),
          why("inflation", "Inflation · heating", "i_mom", "CPI y/y +0.3 pp over 12 months", 0.8, D1),
          why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.4),
        ],
        regimeContext: [
          { name: "overheating", pp: 0.8 },
          { name: "stagflation", pp: 0.3 },
          { name: "reflation", pp: 0.2 },
        ],
        conflicts: ["Conflicts: markets price cooler inflation than the data (−0.3 pp)", "Agrees: real yield fair (z +0.1)"],
        triggers: [T_CORE_MOM],
      },
      evOf("AU"),
    ),
  ];
  const w = (spec: Omit<CardSpec, "kind" | "volAnnPct"> & { volAnnPct?: number }) =>
    card({ ...spec, kind: "watch", volAnnPct: spec.volAnnPct ?? 10 }, evOf(spec.target), oversizeRateOf(sc, spec.target));
  const watch = [
    w({
      target: "EQ",
      tilt: -1.9,
      range: [-14.2, 9.8],
      rangeSpells: 12,
      status: { kind: "downgraded", since: D },
      why: [
        why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.7),
        why("inflation", "Inflation · heating", "i_mom", "core CPI y/y +0.4 pp over 12 months", -0.6, D1),
        why("trend", "Trend · rising", "TR", "12-month excess return +4.0% (z +0.3)", 0.3),
      ],
      regimeContext: [
        { name: "overheating", pp: -0.6 },
        { name: "late_cycle", pp: -0.3 },
      ],
      conflicts: ["Agrees: equities rich vs bonds (z −0.9)", "Neutral: recession odds 8%"],
      triggers: [T_ONE_YEAR],
    }),
    w({
      target: "IG",
      tilt: -0.6,
      range: [-3.1, 1.4],
      rangeSpells: 8,
      status: { kind: "new", since: D },
      why: [
        why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.4),
        why("trend", "Trend · falling", "TR", "12-month excess return −0.8% (z −0.3)", -0.3),
        why("growth", "Growth · flat", "g_mom", "payrolls y/y −0.1 pp over 12 months", 0.1, D1),
      ],
      regimeContext: [
        { name: "late_cycle", pp: -0.1 },
        { name: "overheating", pp: 0.1 },
      ],
      conflicts: ["Agrees: credit rich (Baa − Aaa z −1.3)", "Neutral: stress calm"],
      triggers: [],
    }),
    w({
      target: "SL",
      tilt: 0.9,
      range: null,
      rangeSpells: 4,
      status: { kind: "unchanged", since: "2026-09" },
      why: [
        why("trend", "Trend · rising", "TR", "12-month return +3.4% (z +0.5)", 0.5),
        why("growth", "Growth · improving", "g_mom", "IP y/y +0.4 pp over 12 months", 0.3, D1),
        why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.2),
      ],
      regimeContext: [{ name: "reflation", pp: 0.3 }],
      conflicts: ["Agrees: markets price firmer growth than the data (+0.2 pp)"],
      triggers: [{ coord: "TR", now: "12-month return +3.4%", threshold: "12-month return turns negative by month-end", effect: "flip", nextRelease: "month-end" }],
    }),
    w({
      target: "USD",
      tilt: 1.2,
      range: [-5.0, 6.8],
      rangeSpells: 7,
      status: { kind: "new", since: D },
      why: [
        why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", 0.7),
        why("trend", "Trend · rising", "TR", "12-month change +2.1% (z +0.2)", 0.2),
      ],
      regimeContext: [{ name: "overheating", pp: 0.3 }],
      conflicts: ["Agrees: priced path, pricing hikes (+40 bp)"],
      triggers: [T_ONE_YEAR],
    }),
  ];
  return { calls, watch };
}

function noCallWatch(sc: Scenario, evOf: (id: TargetId) => RegimeRecordTarget): Card[] {
  const trendOnly = (target: TargetId, tilt: number, native: string, status: Card["status"]) =>
    card(
      {
        target,
        kind: "watch",
        tilt,
        range: target === "EQ" ? [-15.0, 10.5] : null,
        rangeSpells: target === "EQ" ? 10 : 3,
        status,
        volAnnPct: target === "EQ" ? 16 : 8,
        why: [why("trend", tilt < 0 ? "Trend · falling" : "Trend · rising", "TR", native, tilt)],
        regimeContext: null,
        conflicts: [],
        triggers: [{ coord: "TR", now: native, threshold: "12-month return changes sign by month-end", effect: "flip", nextRelease: "month-end" }],
      },
      evOf(target),
      oversizeRateOf(sc, target),
    );
  return [
    trendOnly("EQ", -1.2, "12-month excess return −5.5% (z −0.8)", { kind: "new", since: D }),
    trendOnly("USD", 0.8, "12-month change +3.9% (z +0.9)", { kind: "unchanged", since: "2026-07" }),
  ];
}

// ---------------------------------------------------------------- now: context blocks

const STATE_NATIVE: Record<CoordId, string> = {
  g_lvl: "IP y/y 1.2%, payrolls y/y 1.1%, unemployment 0.3 pp above its 12-month low",
  g_mom: "IP y/y +0.4 pp, payrolls y/y −0.1 pp, unemployment +0.2 pp over 12 months",
  i_lvl: "CPI y/y 2.9%, core 2.8%",
  i_mom: "CPI y/y +0.3 pp, core +0.4 pp over 12 months",
  p_stance: "Real fed funds 1.3% (fed funds 4.1% − core 2.8%)",
  p_path: "1y yield − fed funds +0.4 pp",
  p_mom: "1y yield +0.9 pp over 12 months",
  m_growth: "Equities +6% over 6 months; cyclicals − defensives +2%; Baa − 10y −0.1 pp; 10y − 3m +0.5 pp",
  m_infl: "Commodities +3% over 6 months; 10y yield +0.2 pp",
  v_eq: "Excess CAPE yield 1.2%",
  v_bond: "Real 10y yield 1.9%",
  v_credit: "Baa − Aaa 62 bp",
  s_vol: "Realised volatility 13%/yr",
  s_credit: "Baa − Aaa −4 bp over 3 months",
};

const CHIP_WORDS: Record<BlockId, [string, string]> = {
  growth: ["improving", "slowing"],
  inflation: ["heating", "cooling"],
  policy: ["tightening", "easing"],
  pricing: ["firming", "softening"],
  valuation: ["cheap", "rich"],
  stress: ["stressed", "calm"],
};

/** A target's own 12-month trend reading in words, consistent with its score: "12-month excess return +4.2% (z +0.5)". */
function trendNative(id: TargetId, s: number): string {
  const t = targetCfg(id);
  const what = id === "USD" ? "12-month change" : t.vs === "cash" ? "12-month excess return" : "12-month return";
  const vol = id === "DUR" || id === "IG" ? 3 : id === "USD" ? 4 : 7;
  return `${what} ${signedText(r1(vol * s))}% (z ${signedText(r1(0.7 * s))})`;
}

/**
 * Made-up linear driver lines for a target without a card: one per nonzero
 * sign, the other lines sharing half of the linear tilt and the own trend
 * taking the rest (so the lines sum to the linear tilt at 1 dp).
 */
function linearLines(id: TargetId, linearPp: number, s: number, h: RegimeHistory): WhyLine[] {
  const t = targetCfg(id);
  if (!t.signs) return [];
  const types = COORD_TYPES.filter((_, k) => t.signs![k] !== 0);
  const others = types.length - 1;
  const otherPp = others ? r1(linearPp / 2 / others) : 0;
  return types.map((type) => {
    const pp = type === "TR" ? r1(linearPp - others * otherPp) : otherPp;
    if (type === "TR") return why("trend", s < 0 ? "Trend · falling" : "Trend · rising", "TR", trendNative(id, s), pp);
    const coord = coordForType(t, type)!;
    const block = coordinate(coord).block;
    const z = h.coords[coord][T - 1] as number;
    const words = CHIP_WORDS[block];
    const chip = `${CONFIG.blocks.list.find((b) => b.id === block)!.label} · ${z >= 0 ? words[0] : words[1]}`;
    return why(block, chip, type === "V" ? "V" : coord, STATE_NATIVE[coord], pp, mainObsMonth(coord));
  });
}

/** Made-up exact split of a regime-context tilt over the six blocks (sums to total at 2 dp). */
function shapleySplit(total: number): NonNullable<TargetRow["shapleyPp"]> {
  const w = [0.3, 0.25, 0.15, 0.1, 0.12, 0.08];
  const vals = w.map((x) => r2(total * x));
  vals[vals.length - 1] = r2(total - vals.slice(0, -1).reduce((a, b) => a + b, 0));
  return Object.fromEntries(BLOCK_IDS.map((b, k) => [b, vals[k]])) as NonNullable<TargetRow["shapleyPp"]>;
}

function zWord(c: { upAt: number; downAt: number; words: { up: string; mid: string; down: string } }, z: number): string {
  return z >= c.upAt ? c.words.up : z <= c.downAt ? c.words.down : c.words.mid;
}

function chipsBlock(h: RegimeHistory, pricing: PricingRow[], noveltyPct: number): RegimeNow["regime"]["chips"] {
  const zNow = (id: CoordId) => h.coords[id][T - 1] as number;
  const out: RegimeNow["regime"]["chips"] = [];
  for (const c of CONFIG.chips.list) {
    switch (c.kind) {
      case "zThreshold": {
        const z = zNow(c.coords[0]);
        const native = c.id === "policy" ? `Real fed funds 1.3% (fed funds 4.1% − core CPI 2.8%, Oct) against a ${c.neutralBandPct[0]}–${c.neutralBandPct[1]}% neutral band` : STATE_NATIVE[c.coords[0]];
        out.push({ id: c.id, label: c.label, word: zWord(c, z), z, native, obsMonth: D });
        break;
      }
      case "nativeThreshold": {
        const implied = 40;
        const word = implied >= c.upAt ? c.words.up : implied <= c.downAt ? c.words.down : c.words.mid;
        out.push({ id: c.id, label: c.label, word, z: null, native: "+40 bp over 12 months priced (1y Treasury − fed funds, Nov month-end); 2y − fed funds +25 bp", obsMonth: D });
        break;
      }
      case "meanZBands": {
        const z = r2((zNow("s_vol") + zNow("s_credit")) / 2);
        const word = c.bands.find((b) => b.below === null || z < b.below)!.word;
        out.push({ id: c.id, label: c.label, word, z, native: `${STATE_NATIVE.s_vol}; ${STATE_NATIVE.s_credit}`, obsMonth: D });
        break;
      }
      case "pricingGap": {
        const row = pricing.find((p) => `markets${p.id[0].toUpperCase()}${p.id.slice(1)}` === c.id)!;
        const unit = row.unit === "bp" ? " bp" : " pp";
        const word = row.flagged ? (row.gap < 0 ? "markets price weaker" : "markets price stronger") : "in line";
        out.push({ id: c.id, label: c.label, word, z: null, native: `Gap ${row.gap > 0 ? "+" : ""}${row.gap}${unit} (markets plus data vs data alone)`, obsMonth: row.obsMonth });
        break;
      }
      case "percentile":
        out.push({ id: c.id, label: c.label, word: noveltyPct >= c.upAt ? c.words.up : c.words.mid, z: null, native: `${noveltyPct}th percentile of past distances`, obsMonth: D });
        break;
    }
  }
  return out;
}

function regimeBlock(sc: Scenario, h: RegimeHistory, pricing: PricingRow[]): RegimeNow["regime"] {
  const final = sc.names[2];
  const names = NAME_IDS.map((id, k) => ({ id, label: regimeName(id).label, p: final[k] }));
  const modalIdx = final.indexOf(Math.max(...final));
  const modal = NAME_IDS[modalIdx];
  const series = h.names[modal];
  let since = MONTHS[0];
  for (let i = T - 1; i > 0; i--) {
    if (series[i] >= CONFIG.regimes.headline.sinceLevel && series[i - 1] < CONFIG.regimes.headline.sinceLevel) {
      since = MONTHS[i];
      break;
    }
  }
  const dir = CONFIG.regimes.direction;
  const word = sc.inflationP >= dir.risingAt ? "rising" : sc.inflationP <= dir.fallingAt ? "falling" : "flat";
  const label = (id: NameId) => regimeName(id).label;
  const alert = sc.id === "no-call" ? `Regime change: ${label(modal)} has led above 50% for ${CONFIG.regimes.headline.alertMonths} months (was ${label("overheating")})` : null;
  const noveltyPct = sc.id === "no-edge" ? 87 : 62;
  const fwd = toHundredths([0.3, 0.17, 0.24, 0.08, 0.06, 0.05, 0.06, 0.04]);
  // Per-spell mean 12-month outcomes of the main targets (made up), omitting targets with no data in the spell.
  const rng = makeRng(sc.seed ^ 0xa11a);
  const spell = (start: Month, end: Month, share: number, regime: NameId) => ({
    start,
    end,
    share,
    regime,
    outcomes: (["EQ", "DUR", "CM", "AU"] as const).filter((t) => targetCfg(t).firstReturnMonth <= start).map((target) => ({ target, pp12: half(12 * (rng.uniform() - 0.4)) })),
  });
  // A flip leads away from today's most likely name: the smallest move on each axis and the name it reaches.
  const flips: RegimeNow["regime"]["flips"] =
    sc.id === "no-edge"
      ? "not close"
      : sc.id === "no-call"
        ? [
            { coord: "i_lvl", move: `core CPI y/y falls 0.4 pp (→ ${label("disinflationary_slowdown")})`, nextRelease: "2027-01-13" },
            { coord: "g_mom", move: `payrolls y/y momentum rises 0.3 pp (→ ${label("overheating")})`, nextRelease: "next release" },
          ]
        : [
            { coord: "i_lvl", move: `core CPI y/y falls 0.3 pp (→ ${label("goldilocks")})`, nextRelease: "2027-01-13" },
            { coord: "g_mom", move: `payrolls y/y momentum falls 0.4 pp (→ ${label("late_cycle")})`, nextRelease: "next release" },
          ];
  return {
    names,
    modal,
    since,
    mixed: final[modalIdx] < CONFIG.regimes.headline.mixedBelow,
    inflationDir: { p: sc.inflationP, word },
    display: sc.id === "no-call" ? "words" : "numeric",
    alert,
    chips: chipsBlock(h, pricing, noveltyPct),
    frameNote: CONFIG.regimes.frameSensitivity.frameNote[0].toUpperCase() + CONFIG.regimes.frameSensitivity.frameNote.slice(1),
    altFrame: { modal: sc.id === "no-edge" ? "disinflationary_slowdown" : sc.id === "no-call" ? "overheating" : "late_cycle", p: 0.38 },
    flips,
    novelty: { pct: noveltyPct, unusual: noveltyPct >= CONFIG.analog.novelty.unusualPct },
    analogs: {
      kish: 144,
      spells80: 9,
      spells: [
        spell("1965-03", "1966-08", 0.14, "overheating"),
        spell("1994-02", "1995-03", 0.12, "late_cycle"),
        spell("2006-01", "2006-12", 0.09, "overheating"),
        spell("2016-10", "2018-06", 0.08, "goldilocks"),
        spell("1988-04", "1989-05", 0.07, "late_cycle"),
      ],
    },
    forward12: NAME_IDS.map((id, k) => ({ id, p: fwd[k] })),
    // Σ at D in REGIME_AXES order (made up, positive definite).
    measurementCov: [
      [0.3, 0.1, 0.02, 0.01],
      [0.1, 0.4, 0.01, 0.03],
      [0.02, 0.01, 0.12, 0.04],
      [0.01, 0.03, 0.04, 0.2],
    ],
  };
}

/** The pricing readouts' record rows: penalised p, Holm across the three readouts, the badge from it, and the counts from the history. */
function pricingRecord(base: PricingBase[], h: RegimeHistory): { rows: PricingRow[]; record: RegimeRecord["pricing"] } {
  const pHolm = holm(base.map((b) => b.pPen));
  const record: RegimeRecord["pricing"] = [];
  const rows: PricingRow[] = base.map((b, k) => {
    const counts = pricingCounts(h, b.id);
    const pct = r1(100 * (1 - b.pPen / K_SPEC));
    const holmP = r3(pHolm[k]);
    record.push({ id: b.id, icU: icAt(pct, 0.024), pct, pPen: b.pPen, pHolm: holmP, oosRmseDataOnly: PRICING_RMSE[b.id], ...counts });
    return { ...b, badge: holmP <= CONFIG.pricing.alpha, ...counts };
  });
  return { rows, record };
}

function nowFor(sc: Scenario, h: RegimeHistory, evs: RegimeRecordTarget[], pricing: PricingRow[], macro: { rec: MacroOutcome; inf: MacroOutcome }): RegimeNow {
  const evOf = (id: TargetId) => evs.find((e) => e.id === id)!;
  const staleHY = sc.id === "no-call";
  const { calls, watch } = sc.id === "calls" ? callsCards(sc, evOf) : sc.id === "no-call" ? { calls: [], watch: noCallWatch(sc, evOf) } : { calls: [], watch: [] };
  const cardBy = new Map([...calls, ...watch].map((c) => [c.target, c]));
  const rung4 = sc.operativeRungs.includes(4);
  const targets: TargetRow[] = TARGET_IDS.map((id) => {
    const c = cardBy.get(id);
    const grade = sc.grades[id] ?? "none";
    const s = h.scores[id][T - 1] as number;
    // A stale target carries no tilt; without a demonstrated edge nothing does.
    const stale = staleHY && id === "HY";
    const tilt = sc.id === "no-edge" || stale ? 0 : (c?.tiltPp12 ?? r1(s * 0.6));
    const contextPp = !rung4 || tilt === 0 ? 0 : c?.regimeContext ? r1(c.regimeContext.reduce((a, x) => a + x.pp, 0)) : r1(0.15 * tilt);
    const lines = c ? c.why : id === "EQ_DUR" || tilt === 0 ? [] : linearLines(id, r1(tilt - contextPp), s, h);
    const triggers: Trigger[] = c
      ? c.triggers
      : id === "EQ_DUR" || tilt === 0
        ? []
        : [{ coord: "TR", now: trendNative(id, s), threshold: `${trendNative(id, s).split(" ")[0]} ${trendNative(id, s).split(" ")[1]} changes sign by month-end`, effect: "flip", nextRelease: "month-end" }];
    return {
      id,
      status: stale ? ("stale" as const) : ("ok" as const),
      s,
      tiltPp12: tilt,
      normalPp12: NORMALS[id],
      grade,
      isCall: c?.kind === "call",
      why: lines,
      shapleyPp: rung4 && tilt !== 0 ? shapleySplit(contextPp) : null,
      triggers,
    };
  });
  const eq = targets.find((t) => t.id === "EQ")!;
  const dur = targets.find((t) => t.id === "DUR")!;
  const eqDur = targets.find((t) => t.id === "EQ_DUR")!;
  eqDur.tiltPp12 = r1(eq.tiltPp12 - dur.tiltPp12);
  // Spreads equal their legs: the regime-context split of EQ_DUR is EQ's minus DUR's.
  const eqSh = eq.shapleyPp;
  const durSh = dur.shapleyPp;
  eqDur.shapleyPp = eqSh && durSh ? (Object.fromEntries(BLOCK_IDS.map((b) => [b, r2(eqSh[b] - durSh[b])])) as NonNullable<TargetRow["shapleyPp"]>) : null;
  // ... and its driver lines are EQ's followed by DUR's with the sign reversed.
  const legLines = (leg: TargetRow, sign: number): WhyLine[] => leg.why.map((l) => ({ ...l, chip: `${targetCfg(leg.id).label}: ${l.chip}`, pp: r1(sign * l.pp) }));
  eqDur.why = eqDur.tiltPp12 === 0 ? [] : [...legLines(eq, 1), ...legLines(dur, -1)];

  const state = COORD_IDS.map((id) => {
    const z = h.coords[id][T - 1] as number;
    const at = (k: number) => h.coords[id][T - 1 - k] as number;
    return {
      id,
      block: coordinate(id).block,
      z,
      pct: Math.round(100 * normCdf(z)),
      d1: r2(z - at(1)),
      d3: r2(z - at(3)),
      native: STATE_NATIVE[id],
      obsMonth: mainObsMonth(id),
      frame: coordinate(id).frame,
    };
  });

  // Expected false calls: the sum of the BH q of the calls shown (spec 5.8).
  const falseCalls = r2(calls.reduce((s, c) => s + evOf(c.target).h1.q, 0));
  const chanceOf = (rawPasses: number) => ({
    tests: EV.totalTests,
    rawPasses,
    rawExpected: { mean: 1.6, lo: 0, hi: 4 },
    watchExpected: sc.id === "no-edge" ? { mean: 0, lo: 0, hi: 0 } : { mean: 1.4, lo: 0, hi: 3 },
    expectedFalseCalls: falseCalls,
  });
  // The engine's verdict wording (takeaways.verdictSentence): the operative clause names the rungs in use, and an oversize rung
  // (amendment A9) is named as not counted rather than as adding nothing.
  const overRungs = sc.oversizeRung ? [{ rung: sc.oversizeRung.rung, rejection5: sc.oversizeRung.rate }] : [];
  const clause = operativeClause(sc.operativeRungs, overRungs);
  const overNoEdge = overRungs.length ? ` ${oversizeRungClause(overRungs)}` : "";
  const verdicts: Record<ScenarioId, RegimeNow["verdict"]> = {
    calls: {
      kind: "calls",
      sentence: `Three asset calls clear the bar this month. ${clause}`,
      sinceLastMonth: ["New: underweight 7-10y Treasuries", "Upgraded: overweight gold", "Downgraded: underweight US equities (now Watch)", "Overheating 52% → 41%"],
      operativeRungs: sc.operativeRungs,
      chance: chanceOf(5),
    },
    "no-call": {
      kind: "no-call",
      sentence: `No asset call clears the bar this month: no tactical tilt is supported. ${clause}`,
      sinceLastMonth: [
        `Dropped: underweight 7-10y Treasuries (strength ${Math.abs(sc.finalS.DUR).toFixed(1)}, below ${CONFIG.calls.hysteresis})`,
        "Late cycle 52% → 56%",
        "High yield stale: VWEHX not yet through Nov",
      ],
      operativeRungs: sc.operativeRungs,
      chance: chanceOf(2),
    },
    "no-edge": {
      kind: "no-edge",
      sentence: `No demonstrated edge: no signal layer beats chance out of sample.${overNoEdge} No tactical tilt is supported; the regime and pricing below are descriptive.`,
      sinceLastMonth: ["Goldilocks 31% → 33%"],
      operativeRungs: sc.operativeRungs,
      chance: chanceOf(1),
    },
  };

  // The no-call card (takeaways.buildNoCall): the three nearest non-stale targets by grade then |s|, with what each lacks;
  // a "qualify" trigger only when strength is the one thing missing. noCallShare: months since the ladder start with no call.
  let noCall: RegimeNow["noCall"] = null;
  if (sc.id === "no-call") {
    const rank: Record<Grade, number> = { strong: 3, moderate: 2, watch: 1, none: 0 };
    const ids = TARGET_IDS.filter((id) => !(staleHY && id === "HY")).sort(
      (a, b) => rank[evOf(b).grade] - rank[evOf(a).grade] || Math.abs(h.scores[b][T - 1] as number) - Math.abs(h.scores[a][T - 1] as number) || TARGET_IDS.indexOf(a) - TARGET_IDS.indexOf(b),
    );
    const nearest = ids.slice(0, 3).map((id) => {
      const s = h.scores[id][T - 1] as number;
      const wasCall = h.status[id][T - 2] === "C";
      const lacks = lacksOf(sc, evOf(id), s, wasCall);
      const onlyStrength = lacks.length === 1 && lacks[0].startsWith("strength ");
      const bar = wasCall ? CONFIG.calls.hysteresis : CONFIG.calls.enter;
      const trigger: Trigger | null = onlyStrength
        ? { coord: "TR", now: trendNative(id, s), threshold: `${trendNative(id, s).split(" (")[0].replace(/[+−]?\d+(\.\d)?%$/, `${s < 0 ? MINUS : "+"}${(Math.abs(r1((id === "DUR" ? 3 : 7) * bar))).toFixed(1)}%`)} or beyond by month-end`, effect: "qualify", nextRelease: "month-end" }
        : null;
      return { target: id, grade: evOf(id).grade, lacks, trigger };
    });
    const from = idx(mainWindow[0]);
    let none = 0;
    for (let i = from; i < T; i++) if (!TARGET_IDS.some((id) => h.status[id][i] === "C")) none++;
    noCall = { nearest, noCallShare: r2(none / (T - from)) };
  }

  return {
    meta: {
      version: CONFIG.version,
      configSha256: CONFIG_SHA256,
      codeRev: "fixture",
      generatedAt: GENERATED_AT,
      decisionMonth: D,
      obsMonths: Object.fromEntries(COORD_IDS.map((id) => [id, obsMonthsFor(id)])) as RegimeNow["meta"]["obsMonths"],
      marketsAsOf: "2026-11-30",
      officialHeld: false,
      staleInputs: staleHY ? [{ id: "VWEHX", expected: D, last: D1 }] : [],
      nextOfficialUpdate: "2027-01-01",
      statisticsExamined: CONFIG.statisticsExamined.total,
    },
    verdict: verdicts[sc.id],
    calls,
    watch,
    watchOnMain: sc.id === "calls",
    noCall,
    macro,
    pricing,
    regime: regimeBlock(sc, h, pricing),
    state,
    targets,
    provisional: null,
  };
}

// ---------------------------------------------------------------- record

/** The two legs of each config splice: [academic leg, tail]. */
const SPLICE_LEGS: Record<string, [string, string]> = {
  EQ_SPY: ["French Mkt − RF", "SPY − cash"],
  CD_SPDR: ["French 12 industries, cyclicals − defensives", "mean(XLY, XLI, XLK) − mean(XLP, XLU, XLV)"],
  SL_IWM: ["French SMB", "IWM − IVV"],
  IG_LQD: ["Goyal corpr − ltr", "LQD − 8.5y par bond"],
  CM_DBC: ["AQR Century commodities (excess)", "DBC − cash"],
  AU_GLD: ["BoE XUMLGPD − cash", "GLD − cash"],
  INTL_DEVEXUS: ["French Ind_all − US", "French Developed ex US − US"],
  INTL_EFA: ["French Developed ex US − US", "EFA − SPY"],
  cash: ["French RF", "DGS1MO at the prior month-end / 12"],
  s_vol_daily: ["French daily Mkt", "^GSPC daily"],
  v_eq_price: ["Shiller P", "^GSPC monthly average of daily closes"],
};

function recordFor(sc: Scenario, now: RegimeNow, targets: RegimeRecordTarget[], pricing: RegimeRecord["pricing"]): RegimeRecord {
  const rng = makeRng(sc.seed ^ 0x5eed);
  const win = (family: DrawFamilyId, start: Month, end: Month) => ({ window: [start, end] as [Month, Month], n: placeboDrawCount(monthDiff(start, end) + 1, family), family });
  const mainDraws = win("main", mainWindow[0], mainWindow[1]);
  check(mainDraws.n === N_MAIN, "main family draw count");

  // The ladder: one-sided p = rank / (draws + 1) on the main family's draws, × K_spec, Holm over the four rungs. An oversize rung
  // stays in the Holm step (m = 4) but the other rungs see it as p = 1 (A9-STAT-2, as evaluate.selectLadder); it keeps its own pHolm.
  const passes = new Set(sc.operativeRungs);
  const overRung = sc.oversizeRung?.rung ?? null;
  check(overRung === null || !passes.has(overRung), `${sc.id}: an oversize rung cannot be operative`);
  const rungs = [1, 2, 3, 4] as const;
  // An oversize rung is made one that would pass on its own numbers, so the page shows it blocked by the calibration alone.
  const looksPassing = (rung: 1 | 2 | 3 | 4) => passes.has(rung) || rung === overRung;
  const rankOf = (rung: 1 | 2 | 3 | 4) => (looksPassing(rung) ? (rung === 4 ? 2 : 1) : Math.round(N_MAIN * (0.18 + 0.12 * rung)));
  const pPen = rungs.map((rung) => Math.min(1, (K_SPEC * rankOf(rung)) / (N_MAIN + 1)));
  const pHolmOwn = holm(pPen);
  const pHolmMasked = holm(pPen.map((x, k) => (rungs[k] === overRung ? 1 : x)));
  const pHolm = rungs.map((rung, k) => (rung === overRung ? pHolmOwn[k] : pHolmMasked[k]));
  const ladder = rungs.map((rung, k) => {
    const oversize = rung === overRung;
    const pass = passes.has(rung);
    const looks = looksPassing(rung);
    check(looks === (pHolm[k] <= (EV.families.find((f) => f.id === "ladder")!.alpha ?? 0)), `${sc.id} rung ${rung}: its numbers disagree with its Holm p`);
    check(pass === (looks && !oversize), `${sc.id} rung ${rung}: pass must be its Holm result unless the rung is oversize`);
    const pct = r1((100 * (N_MAIN - (rankOf(rung) - 1))) / N_MAIN);
    return {
      rung,
      window: [rung === 4 ? EV.windows.rung4.start : EV.windows.ladder.start, mainWindow[1]] as [Month, Month],
      icU: icAt(pct, 0.012),
      pct,
      pPen: r3(pPen[k]),
      pHolm: r3(pHolm[k]),
      icA: looks ? r3(0.03 - 0.004 * rung) : r3(0.006 - 0.004 * rung),
      icB: looks ? r3(0.022 - 0.003 * rung) : r3(-0.002 * rung),
      pctB: looks ? r1(86 + rung) : r1(48 - 3 * rung),
      pass,
      nullMean: r3(0.001 * (rung - 2)),
      // amendment A9: the accepted calibration found this rung's test oversize, so it cannot pass whatever its p
      oversize,
    };
  });

  // Every splice's overlap check: the target's live-tail splice reuses its per-target figures; the rest are made up.
  const srng = makeRng(sc.seed ^ 0x5911ce);
  const end = (b: string): Month => (b === "sourceEnd" ? D1 : b);
  const spliceRow = (id: string, target: TargetId | null, overlap: readonly [string, string], minCorr: number, corr: number, teAnnPct: number): RegimeRecord["splices"][number] => {
    const [academic, tail] = SPLICE_LEGS[id];
    return { id, target, academic, tail, overlap: [overlap[0], end(overlap[1])], corr, minCorr, teAnnPct, pass: corr >= minCorr };
  };
  const madeUp = (minCorr: number) => [r3(Math.min(0.998, minCorr + 0.01 + 0.03 * srng.uniform())), r1(0.5 + 3 * srng.uniform())] as const;
  const splices: RegimeRecord["splices"] = [];
  for (const t of CONFIG.targets.list) {
    t.splices.forEach((sp, k) => {
      const own = k === t.splices.length - 1 ? targets.find((x) => x.id === t.id)?.splice : null;
      const [corr, te] = own ? [own.corr, own.teAnnPct] : madeUp(sp.minCorr);
      splices.push(spliceRow(sp.id, t.id, sp.overlap, sp.minCorr, corr, te));
    });
  }
  splices.push(spliceRow("cash", null, CONFIG.cash.splice.overlap, CONFIG.cash.splice.minCorr, ...madeUp(CONFIG.cash.splice.minCorr)));
  for (const sp of CONFIG.stateSplices.list) splices.push(spliceRow(sp.id, null, sp.overlap, sp.minCorr, ...madeUp(sp.minCorr)));

  const macroWin = win("macro", EV.windows.macro.start, addMonths(D, -EV.windows.macro.endLag));
  const reliability = (shift: number) =>
    Array.from({ length: 10 }, (_, k) => ({ bin: `${k * 10}–${(k + 1) * 10}%`, p: r2(k / 10 + 0.05), freq: r2(clamp(k / 10 + 0.05 + shift * (rng.uniform() - 0.5), 0, 1)), n: 10 + Math.floor(60 * rng.uniform()) }));
  const recOnsets = ["1980", "1981", "1990", "2001", "2007", "2020"];
  const macroHolm = holm([now.macro.rec.pPen, now.macro.inf.pPen]);
  check(now.macro.inf.supported === (macroHolm[1] <= 0.05 && now.macro.inf.dBrier > 0), `${sc.id}: inflation odds supported disagrees with the Holm p`);
  const macro = [
    {
      id: "rec" as const,
      dBrier: now.macro.rec.dBrier,
      pct: r1(100 * clamp(1 - now.macro.rec.pPen / K_SPEC, 0, 1) || 38.5),
      pPen: now.macro.rec.pPen,
      pHolm: r3(macroHolm[0]),
      loro: recOnsets.map((left) => ({ left, dBrier: r3(-0.004 + 0.006 * rng.uniform()) })),
      reliability: reliability(0.2),
    },
    { id: "inf" as const, dBrier: now.macro.inf.dBrier, pct: r1(100 * (1 - now.macro.inf.pPen / K_SPEC)), pPen: now.macro.inf.pPen, pHolm: r3(macroHolm[1]), loro: [], reliability: reliability(0.1) },
  ];

  const calibration = REGIME_AXES.map((axis, k) => ({
    axis,
    slope: sc.id === "no-call" && axis === "i_mom" ? 1.46 : r2(0.85 + 0.1 * k),
    bins: Array.from({ length: 5 }, (_, b) => ({ p: r2(0.1 + 0.2 * b), freq: r2(clamp(0.1 + 0.2 * b + 0.08 * (rng.uniform() - 0.5), 0, 1)), n: 40 + Math.floor(80 * rng.uniform()) })),
  }));

  // Power by test (the engine's ids: ladder:r1..r4, h1:<target>) and the smallest detectable effect.
  const powerTests = [...GATED_TESTS];
  const centre = (test: string, k: number) => (test.startsWith("ladder:") ? 0.026 + 0.004 * k : 0.06 + 0.004 * (k % 5));
  // An oversize test cannot pass, so its power is 0 and its mde null (amendment A9, as evaluate.powerAnalysis).
  const oversizePowerTest = sc.oversizeTarget ? `h1:${sc.oversizeTarget.id}` : sc.oversizeRung ? `ladder:r${sc.oversizeRung.rung}` : null;
  const power = powerTests.flatMap((test, k) =>
    EV.power.rhos.map((rho) => ({ test, rho, power: test === oversizePowerTest ? 0 : r2(clamp(1 / (1 + Math.exp(-(rho - centre(test, k)) * 90)), 0, 1)) })),
  );
  const mde = Object.fromEntries(powerTests.map((test) => [test, power.find((p) => p.test === test && p.power >= EV.power.mdePower)?.rho ?? null]));

  // The null-size calibration behind nullSize (synthetic data), the system gate calibrated. Every gated test is within
  // maxRejection except the scenario's oversize test (amendment A9): "calls" has an oversize target, "no-call" an oversize rung.
  const overTest = sc.oversizeTarget ? `h1:${sc.oversizeTarget.id}` : sc.oversizeRung ? `ladder:r${sc.oversizeRung.rung}` : null;
  const overRate = sc.oversizeTarget?.rate ?? sc.oversizeRung?.rate ?? null;
  const nullRates = GATED_TESTS.map((test, k) => ({ test, rate: test === overTest && overRate !== null ? overRate : r3(0.041 + 0.003 * (k % 7)) }));
  const nullSize = nullRates.map(({ test, rate }) => ({ test, rejection5: r3(rate) }));
  // The engine's list: recomputed from the test rows (rate > maxRejection), rates as output.publishedOversizeRate publishes them
  // (5 dp, never on or below the limit), each with onOversize's consequence.
  const oversizeList = nullRates
    .filter(({ rate }) => rate > EV.calibration.maxRejection)
    .map(({ test, rate }) => ({ test, rejection5: publishedOversizeRate(rate), consequence: oversizeConsequence(test) }));
  check(oversizeList.length === (overTest ? 1 : 0) && (overTest === null || oversizeList[0].test === overTest), `${sc.id}: the oversize list must hold exactly the scenario's oversize test`);
  const pFloor = 1 / (1 + N_MAIN);
  const nullSizeMeta: RegimeRecord["nullSizeMeta"] = {
    datasets: 540,
    method: CALIBRATION_METHOD,
    drawStride: EV.calibration.drawStride,
    directions: [...EV.calibration.directions],
    pass: true,
    accepted: true,
    createdAt: CALIBRATED_AT,
    systemGate: { rejection5: 0.044, calibrated: true },
    // Every family-wise row beside the level its bar is built to hold (A8 review, A8-STAT-2): Holm and Westfall-Young at the nominal
    // 5%, the system gate and the Strong bar at 5% / K_spec, the Moderate bar at 10% / K_spec. Synthetic values.
    // Amendment A9: n and se (clustered by dataset) beside each row, and the two p-floor rows (the share of tests whose p sits at
    // its floor 1/(1 + draws), against that floor; reported, never gated). The rows without a stated se carry null.
    familyWise: [
      { family: "ladder:holm", rejection5: 0.052, designLevel: EV.calibration.nominal, n: 540, se: 0.0096 },
      { family: "h1:westfall-young", rejection5: 0.061, designLevel: EV.calibration.nominal, n: 2700, se: 0.0101 },
      { family: SYSTEM_GATE_TEST, rejection5: 0.044, designLevel: r3(0.05 / CONFIG.specSearch.kSpec), n: 540, se: 0.0088 },
      { family: STRONG_BAR_TEST, rejection5: 0.031, designLevel: r3(EV.grades.strong.pWYPenMax / CONFIG.specSearch.kSpec), n: 2700, se: 0.0061 },
      { family: MODERATE_BAR_TEST, rejection5: 0.058, designLevel: r3(EV.grades.moderate.qBHPenMax / CONFIG.specSearch.kSpec), n: 2700, se: 0.0089 },
      { family: LADDER_P_FLOOR_TEST, rejection5: 0.009, designLevel: roundSig(pFloor, 6), n: 2160, se: 0.0021 },
      { family: H1_P_FLOOR_TEST, rejection5: 0.012, designLevel: roundSig(pFloor, 6), n: 29700, se: 0.0009 },
    ],
    // Amendment A9: the gated tests above maxRejection and the run rule the file echoes.
    oversize: oversizeList,
    runRule: EV.calibration.runRule,
    // A9 review (A9-STAT-3; reported, never gated): each asset's 1-month rate under each single forced set, beside the pooled
    // row oversize is judged on. Synthetic: spread around the pooled rate; under set "2" (macro state alone) Equities sits above
    // the limit although its pooled row is within it ("calls" and "no-call"), as the synthetic pilots showed.
    byTargetSet: TARGET_IDS.flatMap((target) =>
      FORCED_SET_LABELS.flatMap((set, i) => {
        if (set === "3" && (target === "CM" || target === "USD")) return []; // a structural zero: never exercised under rung 3 alone
        const pooled = nullRates.find((x) => x.test === `h1:${target}`)?.rate ?? 0.05;
        const rate = sc.id !== "no-edge" && target === "EQ" && set === "2" ? 0.0941 : clamp(pooled + 0.004 * (i - 2) + 0.002 * ((target.length + i) % 3), 0, 1);
        return [{ target, set, rejection5: Math.round(rate * 1e4) / 1e4, n: 540, se: Math.round(Math.sqrt((rate * (1 - rate)) / 540) * 1e4) / 1e4 }];
      }),
    ),
  };

  const se = CONFIG.statisticsExamined;
  // Data depth in the engine's shape (realtime.dataDepth): one row per config series id, in config order, with two rows (pseudo
  // real time, then ALFRED) for the real-time series; lag text from the series' timing group. First months are synthetic.
  const FIRST: Record<string, Month> = {
    INDPRO: "1919-01",
    PAYEMS: "1939-01",
    UNRATE: "1948-01",
    CPIAUCNS: "1913-01",
    CPILFENS: "1957-01",
    SAHMREALTIME: "1959-12",
    FEDFUNDS: "1954-07",
    ONE_YEAR: "1953-04",
    DGS2: "1976-06",
    DGS5: "1962-01",
    DGS10: "1962-01",
    DGS1MO: "2001-07",
    T10YIE: "2003-01",
    GS10: "1953-04",
    TB3MS: "1934-01",
    BAA: "1919-01",
    AAA: "1919-01",
    BAA10YM: "1953-04",
    USREC: "1854-12",
    SHILLER_P: "1871-01",
    SHILLER_E: "1871-01",
    DAILY_MKT: "1926-07",
    RET_EQ: "1926-07",
    RET_CD: "1926-07",
    RET_CM: "1926-07",
  };
  const FIRST_VINTAGE: Record<string, Month> = { INDPRO: "1927-01", PAYEMS: "1955-05", UNRATE: "1960-04" };
  const lagText = (lag: number | null) => (lag === null ? "reference" : lag === 0 ? "D" : `D−${lag}`);
  const dataDepth: RegimeRecord["dataDepth"] = seriesIds().flatMap((id): RegimeRecord["dataDepth"] => {
    const def = CONFIG.series[id];
    const first = FIRST[id] ?? "1950-01";
    const lag = lagText(groupLag(def.group));
    if (def.vintage === "alfred")
      return [
        { input: id, first, lag, vintage: "pseudo" },
        { input: id, first: FIRST_VINTAGE[id] ?? first, lag, vintage: "alfred" },
      ];
    return [{ input: id, first, lag, vintage: def.vintage === "nsa-unrevised" ? "nsa-unrevised" : "market" }];
  });

  return {
    meta: {
      inputsSha256: sha256(`synthetic fixture inputs: ${sc.id}`),
      configSha256: CONFIG_SHA256,
      version: CONFIG.version,
      draws: [
        mainDraws,
        macroWin,
        ...PRICING_IDS.map((id) => win(`pricing:${id}`, CONFIG.pricing.start, addMonths(D, -CONFIG.pricing.rows.find((r) => r.id === id)!.outcome.knownLag))),
      ],
      unblindedAt: "synthetic fixture (not unblinded)",
    },
    ladder,
    targets,
    splices,
    macro,
    pricing,
    calibration,
    power,
    mde,
    // Under a closed effective gate (no edge) the draws grade nothing either, so the Watch and call bands are zero (A8-MIN-5);
    // gateOpenRate: the share of main draws whose own ladder re-selection opens the gate (A8-CONF-4). Synthetic values.
    chance: {
      rawPasses: now.verdict.chance.rawPasses,
      rawExpected: [1.6, 0, 4],
      watch: now.watch.length,
      watchExpected: sc.id === "no-edge" ? [0, 0, 0] : [1.4, 0, 3],
      calls: now.calls.length,
      callsExpected: sc.id === "no-edge" ? [0, 0, 0] : [0.5, 0, 2],
      gateOpenRate: 0.037,
    },
    nullSize,
    nullSizeMeta,
    oldRuleCalibration: { nominal: 0.0124, placebo: 0.031 },
    statisticsExamined: { oldPage: 1118, pilots: se.pilots.total, v1: 31, total: se.total },
    variantLog: seedVariantLog(),
    dataDepth,
  };
}

function logFor(): RegimeLog {
  return {
    about: `Append-only live log of the regime engine: one entry per official decision month from ${CONFIG.liveLogStart}, never edited. Synthetic fixture: no live month has been logged yet.`,
    entries: [],
  };
}

// ---------------------------------------------------------------- write

function write(dir: string, name: string, data: unknown, compact: boolean) {
  writeFileSync(join(dir, name), (compact ? JSON.stringify(data) : JSON.stringify(data, null, 2)) + "\n");
}

function buildScenario(sc: Scenario) {
  const macro = macroBlock(sc);
  const base = pricingBase(sc);
  const history = RegimeHistorySchema.parse(buildHistory(sc, macro, base));
  const evs = recordTargets(sc, history);
  const pr = pricingRecord(base, history);
  const now = RegimeNowSchema.parse(nowFor(sc, history, evs, pr.rows, macro));
  for (const t of now.targets) check(t.grade === evs.find((e) => e.id === t.id)!.grade, `${sc.id} ${t.id}: grade differs between now and the record`);
  // Card statuses agree with the walk-forward status in the history: carded this month; "new" was not carded the same
  // way last month; "unchanged" has been since its month and was not the month before; an upgraded call was on Watch.
  for (const c of [...now.calls, ...now.watch]) {
    const at = history.status[c.target];
    const letter = c.kind === "call" ? "C" : "W";
    const what = `${sc.id} ${c.target} (${c.status.kind})`;
    check(at[T - 1] === letter, `${what}: not ${letter} in the history this month`);
    if (c.status.kind === "new") check(at[T - 2] !== letter, `${what}: already ${letter} last month`);
    if (c.status.kind === "unchanged") {
      const j = idx(c.status.since);
      check(at.slice(j).every((x) => x === letter) && at[j - 1] !== letter, `${what}: history does not start the run at ${c.status.since}`);
    }
    if (c.status.kind === "upgraded" && c.kind === "call") check(at[T - 2] === "W", `${what}: not on Watch last month`);
  }
  const record = RegimeRecordSchema.parse(recordFor(sc, now, evs, pr.record));
  const log = RegimeLogSchema.parse(logFor());
  return { now, history, record, log };
}

function main() {
  for (const sc of SCENARIOS) {
    const files = buildScenario(sc);
    const dir = join(OUT, sc.id);
    mkdirSync(dir, { recursive: true });
    write(dir, "regime-now.json", files.now, false);
    write(dir, "regime-history.json", files.history, true);
    write(dir, "regime-record.json", files.record, false);
    write(dir, "regime-log.json", files.log, false);
    console.log(`${sc.id}: ${files.now.verdict.kind}, ${files.now.calls.length} calls, ${files.now.watch.length} watch, ${files.history.months.length} months`);
  }
}

main();
