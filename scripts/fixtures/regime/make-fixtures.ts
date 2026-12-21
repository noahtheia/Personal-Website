// Writes synthetic regime-engine output files for building and testing the
// Signals pages before the engine has run on real data (spec 8, step 8):
//
//   scripts/fixtures/regime/{calls,no-call,no-edge}/regime-{now,history,record,log}.json
//
// Everything here is made up. Values come from a fixed linear congruential
// generator (no Math.random), so reruns produce identical files. Only the NBER
// recession dates (public reference dates, used for shading) are real. Every
// file is validated against lib/regime/schema.ts before it is written.
//
//   node --experimental-strip-types scripts/fixtures/regime/make-fixtures.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, CONFIG_SHA256, coordForType, coordObsLags, coordinate, placeboDrawCount, regimeName, target as targetCfg } from "../../../lib/regime/config.ts";
import { sha256 } from "../../../lib/regime/hash.ts";
import { BLOCK_IDS, COORD_IDS, COORD_TYPES, NAME_IDS, PRICING_IDS, PRIMITIVE_TARGET_IDS, REGIME_AXES, TARGET_IDS } from "../../../lib/regime/ids.ts";
import { normCdf } from "../../../lib/regime/linalg.ts";
import { addMonths, monthDiff, monthRange } from "../../../lib/regime/months.ts";
import {
  RegimeHistorySchema,
  RegimeLogSchema,
  RegimeNowSchema,
  RegimeRecordSchema,
  type Card,
  type MacroOutcome,
  type PricingRow,
  type RegimeHistory,
  type RegimeLog,
  type RegimeNow,
  type RegimeRecord,
  type TargetRow,
  type Trigger,
  type WhyBlock,
  type WhyLine,
} from "../../../lib/regime/schema.ts";
import type { BlockId, CoordId, Grade, Month, NameId, TargetId } from "../../../lib/regime/types.ts";

const OUT = dirname(fileURLToPath(import.meta.url));
const START: Month = "1964-01";
const D: Month = "2026-11";
const MONTHS = monthRange(START, D);
const T = MONTHS.length;
const GENERATED_AT = "2026-12-21T06:00:00.000Z";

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

const r1 = (x: number) => Math.round(x * 10) / 10 + 0;
const r2 = (x: number) => Math.round(x * 100) / 100 + 0;
const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const half = (x: number) => Math.round(x * 2) / 2 + 0;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const idx = (m: Month) => monthDiff(START, m);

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
  finalS: Record<TargetId, number>;
  finalZ: Partial<Record<CoordId, number>>;
  /** Memberships for D−2, D−1, D in NAME_IDS order. */
  names: [number[], number[], number[]];
  inflationP: number;
  operativeRungs: (1 | 2 | 3 | 4)[];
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
    finalZ: {},
    names: [
      [0.55, 0.12, 0.15, 0.04, 0.05, 0.02, 0.05, 0.02],
      [0.52, 0.13, 0.17, 0.04, 0.06, 0.02, 0.04, 0.02],
      [0.41, 0.18, 0.22, 0.06, 0.05, 0.02, 0.04, 0.02],
    ],
    inflationP: 0.68,
    operativeRungs: [1, 2, 4],
  },
  {
    id: "no-call",
    seed: 20261102,
    grades: { DUR: "moderate", CD: "moderate", EQ: "watch", USD: "watch" },
    finalS: { EQ: -0.8, DUR: -0.6, IG: -0.3, HY: -0.2, CD: 0.6, SL: 0.3, CM: 0.2, AU: 0.4, USD: 0.9, INTL: -0.1, EQ_DUR: -0.1 },
    finalZ: { g_mom: -0.38, i_mom: 0.21, p_mom: 0.41 },
    names: [
      [0.44, 0.1, 0.33, 0.05, 0.04, 0.01, 0.02, 0.01],
      [0.3, 0.08, 0.52, 0.05, 0.03, 0.01, 0.01, 0.0],
      [0.25, 0.07, 0.56, 0.07, 0.03, 0.01, 0.01, 0.0],
    ],
    inflationP: 0.52,
    operativeRungs: [1],
  },
  {
    id: "no-edge",
    seed: 20261103,
    grades: {},
    finalS: { EQ: 0.4, DUR: 0.6, IG: 0.2, HY: 0.1, CD: -0.3, SL: -0.5, CM: -0.7, AU: 0.3, USD: -0.2, INTL: 0.5, EQ_DUR: -0.2 },
    finalZ: { g_mom: -0.42, i_lvl: -0.35, i_mom: -0.51, p_mom: -0.33, s_vol: 0.48 },
    names: [
      [0.24, 0.3, 0.15, 0.17, 0.03, 0.04, 0.03, 0.04],
      [0.22, 0.31, 0.15, 0.18, 0.03, 0.04, 0.03, 0.04],
      [0.21, 0.33, 0.14, 0.18, 0.03, 0.04, 0.03, 0.04],
    ],
    inflationP: 0.35,
    operativeRungs: [],
  },
];

// ---------------------------------------------------------------- history

const scoreStart = (id: TargetId): Month => {
  const first = id === "EQ_DUR" ? targetCfg("DUR").firstReturnMonth : targetCfg(id).firstReturnMonth;
  const m = addMonths(first, 60);
  return m < START ? START : m;
};

function buildHistory(sc: Scenario): RegimeHistory {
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

  const scores = {} as Record<TargetId, (number | null)[]>;
  const status = {} as Record<TargetId, ("C" | "W" | "")[]>;
  for (const id of TARGET_IDS) {
    const path = ar1(rng, T, 0.9, 0.95);
    path[T - 1] = sc.finalS[id];
    path[T - 2] = (path[T - 3] + path[T - 1]) / 2;
    const grade = sc.grades[id] ?? "none";
    const isCallNow = (grade === "moderate" || grade === "strong") && Math.abs(sc.finalS[id]) >= CONFIG.calls.enter;
    if ((grade === "moderate" || grade === "strong") && !isCallNow) path[T - 2] = 0.4 * Math.sign(sc.finalS[id]);
    const start = scoreStart(id);
    scores[id] = MONTHS.map((m, i) => (m < start ? null : r1(path[i])));
    const inf = targetCfg(id).inferenceStart;
    let prev = false;
    status[id] = MONTHS.map((m, i) => {
      const s = scores[id][i];
      if (s === null || m < inf || sc.operativeRungs.length === 0) {
        prev = false;
        return "";
      }
      const a = Math.abs(s);
      if (grade === "moderate" || grade === "strong") {
        prev = a >= CONFIG.calls.enter || (prev && a >= CONFIG.calls.hysteresis);
        return prev ? "C" : "";
      }
      prev = false;
      return grade === "watch" && a >= CONFIG.evaluation.grades.watch.absSMin ? "W" : "";
    });
  }

  const analogFrom = CONFIG.analog.firstWindowMonth;
  const rec = MONTHS.map((m, i) => {
    if (m < analogFrom) return null;
    const g = coords.g_mom[i] ?? 0;
    return r2(clamp(1 / (1 + Math.exp(2.2 + 0.9 * g - (nearRecession(m, 12) ? 0.9 : 0) + 0.3 * rng.normal())), 0.01, 0.95));
  });
  const inf = MONTHS.map((m, i) => (m < analogFrom ? null : r2(clamp(1 / (1 + Math.exp(-0.9 * (coords.i_mom[i] ?? 0) + 0.3 * rng.normal())), 0.03, 0.97))));
  // Benchmarks: smoother versions of the same made-up drivers.
  const recBenchmark = MONTHS.map((m, i) => (m < analogFrom ? null : r2(clamp(1 / (1 + Math.exp(2.0 + 0.6 * (coords.m_growth[i] ?? 0) - (nearRecession(m, 12) ? 0.6 : 0))), 0.02, 0.9))));
  const infBenchmark = MONTHS.map((m, i) => (m < analogFrom ? null : r2(clamp(1 / (1 + Math.exp(-0.6 * (coords.i_mom[i] ?? 0) - 0.3 * (coords.i_lvl[i] ?? 0))), 0.05, 0.95))));

  const pricing = {} as RegimeHistory["pricing"];
  for (const id of PRICING_IDS) {
    const row = CONFIG.pricing.rows.find((r) => r.id === id)!;
    const scale = id === "policy" ? 120 : id === "growth" ? 0.8 : 0.5;
    const actual = ar1(rng, T, 0.8, scale, 1e9);
    const lastKnown = T - 1 - row.outcome.knownLag;
    const fromI = idx(CONFIG.pricing.start);
    const round = (x: number) => (id === "policy" ? Math.round(x) : r2(x));
    const dataOnly = actual.map((a) => 0.5 * a + 0.35 * scale * rng.normal());
    const marketImplied = dataOnly.map((d, i) => d + 0.25 * (actual[i] - d) + 0.2 * scale * rng.normal());
    const mi = marketImplied.map((v, i) => (i < fromI ? null : round(v)));
    const dOnly = dataOnly.map((v, i) => (i < fromI ? null : round(v)));
    // Flag rule as in spec 4.9, with a made-up data-only RMSE of 0.4 × scale.
    const flagged = mi.map((v, i) => v !== null && dOnly[i] !== null && Math.abs(v - (dOnly[i] as number)) >= CONFIG.pricing.flagRmse * 0.4 * scale);
    pricing[id] = {
      marketImplied: mi,
      dataOnly: dOnly,
      actual: actual.map((v, i) => (i < fromI || i > lastKnown ? null : round(v))),
      flagged,
    };
  }

  return { months: MONTHS, coords, names, namesHindsight, scores, status, rec, inf, recBenchmark, infBenchmark, pricing, nber: NBER };
}

// ---------------------------------------------------------------- now: helpers

const obsMonthsFor = (id: CoordId): Month[] => coordObsLags(id).map((lag) => addMonths(D, -lag));
const mainObsMonth = (id: CoordId): Month => addMonths(D, -coordinate(id).members[0].inputs[0].obsLag);
const D1 = addMonths(D, -1);

function headline(target: TargetId, dir: "overweight" | "underweight"): string {
  const t = targetCfg(target);
  return `${dir === "overweight" ? "Overweight" : "Underweight"} ${t.label} vs ${t.vs}, next 12 months`;
}

const why = (block: WhyBlock, chip: string, coord: WhyLine["coord"], native: string, pp: number, obsMonth: Month = D): WhyLine => ({ block, chip, coord, native, obsMonth, pp });

type CardSpec = {
  target: TargetId;
  kind: "call" | "watch";
  tilt: number;
  normal: number;
  range: [number, number] | null;
  rangeSpells: number;
  grade: Grade;
  basis: string;
  status: Card["status"];
  volAnnPct: number;
  why: WhyLine[];
  regimeContext: Card["regimeContext"];
  conflicts: string[];
  triggers: Trigger[];
  record: Card["record"];
  flags?: Card["flags"];
};

function card(c: CardSpec): Card {
  const units = c.kind === "watch" ? 0 : c.grade === "strong" ? 1 : 0.5;
  return {
    target: c.target,
    kind: c.kind,
    headline: headline(c.target, c.tilt >= 0 ? "overweight" : "underweight"),
    direction: c.tilt >= 0 ? "overweight" : "underweight",
    tiltPp12: c.tilt,
    normalPp12: c.normal,
    range80: c.range,
    rangeSpells: c.rangeSpells,
    grade: c.grade,
    basis: c.basis,
    status: c.status,
    size: { units, activeWeightPct: r1((units * CONFIG.calls.riskUnit.trackingErrorPct * 100) / c.volAnnPct) },
    why: c.why,
    regimeContext: c.regimeContext,
    conflicts: c.conflicts,
    triggers: c.triggers,
    record: c.record,
    flags: c.flags ?? [],
  };
}

const NORMALS: Record<TargetId, number> = { EQ: 6.3, DUR: 1.4, IG: 0.5, HY: 1.2, CD: 0.4, SL: 0.2, CM: 2.1, AU: 1.0, USD: -0.3, INTL: -0.8, EQ_DUR: 4.9 };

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

function callsCards(): { calls: Card[]; watch: Card[] } {
  const calls = [
    card({
      target: "DUR",
      kind: "call",
      tilt: -1.8,
      normal: NORMALS.DUR,
      range: [-6.1, 3.0],
      rangeSpells: 14,
      grade: "moderate",
      basis: "placebo 99.7th, q 0.07 after search penalty · 10 of 14 strong-score spells right since 1972 · 12-month test agrees (93rd)",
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
      record: { spells: 14, hit: 0.71, meanVsNormalPp: -2.5, liveMonths: 0, liveIcU: null },
    }),
    card({
      target: "CD",
      kind: "call",
      tilt: 2.2,
      normal: NORMALS.CD,
      range: [-3.5, 7.9],
      rangeSpells: 11,
      grade: "moderate",
      basis: "placebo 98.9th, q 0.09 after search penalty · 8 of 11 strong-score spells right since 1972 · 12-month test agrees (86th) · revision-dependent",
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
      record: { spells: 11, hit: 0.73, meanVsNormalPp: 3.0, liveMonths: 0, liveIcU: null },
      flags: ["revision-dependent"],
    }),
    card({
      target: "AU",
      kind: "call",
      tilt: 3.1,
      normal: NORMALS.AU,
      range: [-8.2, 14.6],
      rangeSpells: 9,
      grade: "moderate",
      basis: "placebo 98.1st, q 0.10 after search penalty · 7 of 9 strong-score spells right since 1989 · 12-month test agrees (88th)",
      status: { kind: "upgraded", since: "2026-10" },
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
      record: { spells: 9, hit: 0.78, meanVsNormalPp: 4.5, liveMonths: 0, liveIcU: null },
    }),
  ];
  const w = (spec: Omit<CardSpec, "kind" | "grade" | "volAnnPct"> & { volAnnPct?: number }) => card({ ...spec, kind: "watch", grade: "watch", volAnnPct: spec.volAnnPct ?? 10 });
  const watch = [
    w({
      target: "EQ",
      tilt: -1.9,
      normal: NORMALS.EQ,
      range: [-14.2, 9.8],
      rangeSpells: 12,
      basis: "placebo 93rd at h = 1, not a call: misses the family-wise bar (q 0.24 after search penalty)",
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
      record: { spells: 12, hit: 0.58, meanVsNormalPp: -3.5, liveMonths: 0, liveIcU: null },
    }),
    w({
      target: "IG",
      tilt: -0.6,
      normal: NORMALS.IG,
      range: [-3.1, 1.4],
      rangeSpells: 8,
      basis: "placebo 91st at h = 12, not a call",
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
      record: { spells: 8, hit: 0.63, meanVsNormalPp: -1.0, liveMonths: 0, liveIcU: null },
    }),
    w({
      target: "SL",
      tilt: 0.9,
      normal: NORMALS.SL,
      range: null,
      rangeSpells: 4,
      basis: "placebo 90th at h = 1, not a call",
      status: { kind: "unchanged", since: "2026-09" },
      why: [
        why("trend", "Trend · rising", "TR", "12-month return +3.4% (z +0.5)", 0.5),
        why("growth", "Growth · improving", "g_mom", "IP y/y +0.4 pp over 12 months", 0.3, D1),
        why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", -0.2),
      ],
      regimeContext: [{ name: "reflation", pp: 0.3 }],
      conflicts: ["Agrees: markets price firmer growth than the data (+0.2 pp)"],
      triggers: [{ coord: "TR", now: "12-month return +3.4%", threshold: "12-month return turns negative by month-end", effect: "flip", nextRelease: "month-end" }],
      record: { spells: 6, hit: 0.5, meanVsNormalPp: 1.5, liveMonths: 0, liveIcU: null },
    }),
    w({
      target: "USD",
      tilt: 1.2,
      normal: NORMALS.USD,
      range: [-5.0, 6.8],
      rangeSpells: 7,
      basis: "placebo 92nd at h = 12, not a call",
      status: { kind: "new", since: D },
      why: [
        why("policy", "Policy · tightening", "p_mom", "1y yield +0.9 pp over 12 months", 0.7),
        why("trend", "Trend · rising", "TR", "12-month change +2.1% (z +0.2)", 0.2),
      ],
      regimeContext: [{ name: "overheating", pp: 0.3 }],
      conflicts: ["Agrees: priced path, pricing hikes (+40 bp)"],
      triggers: [T_ONE_YEAR],
      record: { spells: 7, hit: 0.57, meanVsNormalPp: 2.0, liveMonths: 0, liveIcU: null },
    }),
  ];
  return { calls, watch };
}

function noCallWatch(): Card[] {
  const trendOnly = (target: TargetId, tilt: number, native: string, status: Card["status"]) =>
    card({
      target,
      kind: "watch",
      grade: "watch",
      tilt,
      normal: NORMALS[target],
      range: target === "EQ" ? [-15.0, 10.5] : null,
      rangeSpells: target === "EQ" ? 10 : 3,
      basis: "placebo 92nd at h = 1, not a call",
      status,
      volAnnPct: target === "EQ" ? 16 : 8,
      why: [why("trend", tilt < 0 ? "Trend · falling" : "Trend · rising", "TR", native, tilt)],
      regimeContext: null,
      conflicts: [],
      triggers: [{ coord: "TR", now: native, threshold: "12-month return changes sign by month-end", effect: "flip", nextRelease: "month-end" }],
      record: { spells: target === "EQ" ? 10 : 7, hit: 0.6, meanVsNormalPp: tilt < 0 ? -2.0 : 1.5, liveMonths: 0, liveIcU: null },
    });
  return [
    trendOnly("EQ", -1.2, "12-month excess return −5.5% (z −0.8)", { kind: "new", since: D }),
    trendOnly("USD", 0.8, "12-month change +3.9% (z +0.9)", { kind: "unchanged", since: "2026-07" }),
  ];
}

// ---------------------------------------------------------------- now: context blocks

function macroBlock(sc: Scenario): { rec: MacroOutcome; inf: MacroOutcome } {
  const rec: MacroOutcome = {
    p: 0.08,
    benchmark: 0.11,
    baseRate: 0.15,
    supported: false,
    dBrier: -0.002,
    pPen: 0.62,
    loro: false,
    sentence: "Analog onset odds 8%; not shown as a takeaway: they do not beat the yield-curve + Sahm benchmark out of sample",
  };
  const supported = sc.id !== "no-edge";
  const inf: MacroOutcome = supported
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

function pricingBlock(sc: Scenario): PricingRow[] {
  const badge = sc.id === "calls";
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
      badge: false,
      pPen: 0.41,
      convergenceShare: 0.58,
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
      badge,
      pPen: badge ? 0.06 : 0.18,
      convergenceShare: 0.64,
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
      badge: false,
      pPen: 0.72,
      convergenceShare: 0.47,
      sentence: "Markets price +40 bp over 12 months; the reaction function implies +10 bp; data plus markets +25 bp",
    },
  ];
}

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

/**
 * Made-up linear driver lines for a target without a card: one per nonzero
 * sign, the other lines sharing half of the linear tilt and the own trend
 * taking the rest (so the lines sum to the linear tilt at 1 dp).
 */
function linearLines(id: TargetId, linearPp: number, h: RegimeHistory): WhyLine[] {
  const t = targetCfg(id);
  if (!t.signs) return [];
  const types = COORD_TYPES.filter((_, k) => t.signs![k] !== 0);
  const others = types.length - 1;
  const otherPp = others ? r1(linearPp / 2 / others) : 0;
  return types.map((type) => {
    const pp = type === "TR" ? r1(linearPp - others * otherPp) : otherPp;
    if (type === "TR") return why("trend", pp < 0 ? "Trend · falling" : "Trend · rising", "TR", "12-month excess return (made up)", pp);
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
    altFrame: { modal: sc.id === "no-edge" ? "disinflationary_slowdown" : "late_cycle", p: 0.38 },
    flips:
      sc.id === "no-edge"
        ? "not close"
        : [
            { coord: "i_lvl", move: "core CPI y/y falls 0.3 pp (→ Goldilocks)", nextRelease: "2027-01-13" },
            { coord: "g_mom", move: "payrolls y/y momentum falls 0.4 pp (→ Late cycle)", nextRelease: "next release" },
          ],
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

function nowFor(sc: Scenario, h: RegimeHistory): RegimeNow {
  const pricing = pricingBlock(sc);
  const staleHY = sc.id === "no-call";
  const { calls, watch } = sc.id === "calls" ? callsCards() : sc.id === "no-call" ? { calls: [], watch: noCallWatch() } : { calls: [], watch: [] };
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
    const why = c ? c.why : id === "EQ_DUR" || tilt === 0 ? [] : linearLines(id, r1(tilt - contextPp), h);
    const triggers: Trigger[] = c ? c.triggers : id === "EQ_DUR" || tilt === 0 ? [] : [{ coord: "TR", now: "12-month excess return (made up)", threshold: "12-month excess return changes sign by month-end", effect: "flip", nextRelease: "month-end" }];
    return {
      id,
      status: stale ? ("stale" as const) : ("ok" as const),
      s,
      tiltPp12: tilt,
      normalPp12: NORMALS[id],
      grade,
      isCall: c?.kind === "call",
      why,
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

  const verdicts: Record<ScenarioId, RegimeNow["verdict"]> = {
    calls: {
      kind: "calls",
      sentence: "Three asset calls clear the bar this month. Operative: price trend, macro momentum and regime context; valuation adds nothing measurable beyond them.",
      sinceLastMonth: ["New: underweight 7-10y Treasuries", "Upgraded: overweight gold", "Downgraded: underweight US equities (now Watch)", "Overheating 52% → 41%"],
      operativeRungs: sc.operativeRungs,
      chance: { tests: CONFIG.evaluation.totalTests, rawPasses: 5, rawExpected: { mean: 1.6, lo: 0, hi: 4 }, watchExpected: { mean: 1.4, lo: 0, hi: 3 }, expectedFalseCalls: 0.26 },
    },
    "no-call": {
      kind: "no-call",
      sentence: "No asset call clears the bar this month; hold strategic weights. Operative: price trend only; the macro state adds nothing measurable beyond it.",
      sinceLastMonth: ["Dropped: underweight 7-10y Treasuries (strength 0.6, below 0.75)", "Late cycle 52% → 56%", "High yield stale: VWEHX not yet through Nov"],
      operativeRungs: sc.operativeRungs,
      chance: { tests: CONFIG.evaluation.totalTests, rawPasses: 2, rawExpected: { mean: 1.6, lo: 0, hi: 4 }, watchExpected: { mean: 1.4, lo: 0, hi: 3 }, expectedFalseCalls: 0 },
    },
    "no-edge": {
      kind: "no-edge",
      sentence: "No demonstrated edge: no signal layer beats chance out of sample. Hold strategic weights; the regime and pricing below are descriptive.",
      sinceLastMonth: ["Goldilocks 31% → 33%"],
      operativeRungs: sc.operativeRungs,
      chance: { tests: CONFIG.evaluation.totalTests, rawPasses: 1, rawExpected: { mean: 1.6, lo: 0, hi: 4 }, watchExpected: { mean: 1.4, lo: 0, hi: 3 }, expectedFalseCalls: 0 },
    },
  };

  const noCall: RegimeNow["noCall"] =
    sc.id === "no-call"
      ? {
          nearest: [
            {
              target: "DUR",
              grade: "moderate",
              lacks: ["Strength 0.6, below the 0.75 needed for a new call"],
              trigger: { coord: "TR", now: "12-month excess return −2.4% (z −0.5)", threshold: "12-month excess return below −3.6% by month-end", effect: "qualify", nextRelease: "month-end" },
            },
            {
              target: "CD",
              grade: "moderate",
              lacks: ["Strength 0.6, below 0.75", "12-month test disagrees in sign"],
              trigger: { coord: "g_mom", now: "IP y/y +0.1 pp over 12 months (Oct)", threshold: "IP y/y momentum reaches +0.5 pp", effect: "qualify", nextRelease: "next release" },
            },
            { target: "EQ", grade: "watch", lacks: ["Penalised q 0.31, above 0.10 (Moderate needs q ≤ 0.10)", "Only 6 strong-score spells with today's sign (8 needed)"], trigger: null },
          ],
          noCallShare: 0.58,
        }
      : null;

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
    macro: macroBlock(sc),
    pricing,
    regime: regimeBlock(sc, h, pricing),
    state,
    targets,
    provisional: null,
  };
}

// ---------------------------------------------------------------- record

function spellsOf(h: RegimeHistory, id: TargetId, rng: Rng): RegimeRecord["targets"][number]["spells"] {
  const ep = CONFIG.evaluation.episodes;
  const from = idx(targetCfg(id).inferenceStart);
  const to = idx(addMonths(D, -12));
  const runs: [number, number, 1 | -1][] = [];
  for (let i = from; i <= to; i++) {
    const s = h.scores[id][i];
    if (s === null || Math.abs(s) < ep.absS) continue;
    const sign = s > 0 ? 1 : -1;
    const last = runs[runs.length - 1];
    if (last && last[2] === sign && i - last[1] - 1 <= ep.mergeGap) last[1] = i;
    else runs.push([i, i, sign]);
  }
  return runs
    .filter(([a, b]) => b - a + 1 >= ep.minLength)
    .map(([a, b, sign]) => {
      const right = rng.uniform() < 0.65;
      const meanYSign = (right ? sign : -sign) as 1 | -1;
      return { start: MONTHS[a], end: MONTHS[b], sign, meanYSign, meanVsNormalPp: half(meanYSign * (0.5 + 4 * rng.uniform())) };
    });
}

function placeboHist(n: number, shift: number): number[] {
  const w = Array.from({ length: 20 }, (_, k) => Math.exp(-0.5 * ((k - 9.5 - shift) / 3.2) ** 2));
  const tot = w.reduce((a, b) => a + b, 0);
  const counts = w.map((v) => Math.floor((v / tot) * n));
  counts[10] += n - counts.reduce((a, b) => a + b, 0);
  return counts;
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

function recordFor(sc: Scenario, h: RegimeHistory, now: RegimeNow): RegimeRecord {
  const rng = makeRng(sc.seed ^ 0x5eed);
  const lastEval = addMonths(D, -1);
  const win = (start: Month, end: Month) => ({ window: [start, end] as [Month, Month], n: placeboDrawCount(monthDiff(start, end) + 1) });
  const mainDraws = win(CONFIG.evaluation.windows.ladder.start, lastEval);
  const passes = new Set(sc.operativeRungs);
  const ladder = ([1, 2, 3, 4] as const).map((rung) => {
    const start = rung === 4 ? CONFIG.evaluation.windows.rung4.start : CONFIG.evaluation.windows.ladder.start;
    const pass = passes.has(rung);
    const pPen = pass ? r3(0.004 + 0.006 * rung) : r3(0.3 + 0.15 * rung);
    return {
      rung,
      window: [start, lastEval] as [Month, Month],
      icU: pass ? r3(0.064 - 0.01 * rung) : r3(0.004 - 0.002 * rung),
      pct: pass ? 99.6 : r1(61 - 4 * rung),
      pPen,
      pHolm: r3(Math.min(1, pPen * (5 - rung))),
      icA: pass ? r3(0.07 - 0.01 * rung) : 0.006,
      icB: pass ? r3(0.04 - 0.005 * rung) : -0.003,
      pctB: pass ? 88 : 41,
      pass,
      nullMean: r3(0.001 * (rung - 2)),
    };
  });

  const targets = TARGET_IDS.map((id) => {
    const t = targetCfg(id);
    const grade = sc.grades[id] ?? "none";
    const strong = grade === "moderate" || grade === "strong";
    const spells = spellsOf(h, id, rng);
    const hits = spells.filter((s) => s.sign === s.meanYSign).length;
    const decades = CONFIG.evaluation.episodes.lodoDecades.filter((d) => Number(d.slice(0, 4)) + 9 >= Number(t.inferenceStart.slice(0, 4)));
    const splice = t.splices.length
      ? (() => {
          const sp = t.splices[t.splices.length - 1];
          return { tail: TAILS[id] ?? "tail", overlap: [sp.overlap[0], sp.overlap[1] === "sourceEnd" ? "2026-10" : sp.overlap[1]] as [Month, Month], corr: r3(Math.min(0.995, sp.minCorr + 0.03 + 0.02 * rng.uniform())), teAnnPct: r1(0.8 + 3 * rng.uniform()), sensitive: false };
        })()
      : null;
    const n = placeboDrawCount(monthDiff(t.inferenceStart, lastEval) + 1);
    return {
      id,
      start: t.inferenceStart,
      h1: strong
        ? { icU: r3(0.06 + 0.01 * rng.uniform()), pct: 99.2, pWY: 0.012, pPen: 0.006, q: 0.07 }
        : grade === "watch"
          ? { icU: r3(0.035 + 0.01 * rng.uniform()), pct: 92.4, pWY: 0.38, pPen: 0.38, q: 0.24 }
          : { icU: r3(0.02 * (rng.uniform() - 0.5)), pct: r1(20 + 60 * rng.uniform()), pWY: 0.94, pPen: 1, q: 0.9 },
      h12: { icU: r3(strong ? 0.09 : 0.03 * (rng.uniform() - 0.3)), pct: strong ? 91 : r1(30 + 55 * rng.uniform()) },
      icA: r3(strong ? 0.07 : 0.02 * (rng.uniform() - 0.4)),
      icB: r3(strong ? 0.05 : 0.02 * (rng.uniform() - 0.5)),
      decades: decades.map((decade) => ({ decade, icU: r3(strong ? 0.02 + 0.08 * rng.uniform() : 0.08 * (rng.uniform() - 0.5)) })),
      lodo: strong,
      loeo: strong,
      spells,
      callRecord: { spells: spells.length, hit: spells.length ? r2(hits / spells.length) : 0, meanVsNormalPp: half(spells.reduce((a, s) => a + s.sign * s.meanVsNormalPp, 0) / Math.max(1, spells.length)) },
      placeboHist: placeboHist(n, strong ? -0.6 : 0),
      placeboRange: [-0.08, 0.08] as [number, number],
      realtimeVsRevised: { rt: r3(strong ? 0.061 : 0.01), rev: r3(strong ? 0.07 : 0.012), flag: id === "CD" && sc.id === "calls" },
      splice,
      nullMean: r3(0.002 * (rng.uniform() - 0.5)),
      ctR2: r3(strong ? 0.004 : -0.002 * rng.uniform()),
      cwT: r2(strong ? 2.4 : 1.2 * (rng.uniform() - 0.3)),
      grade,
      live: { months: 0, icU: null, callOutcomes: [] },
    };
  });

  // Every splice's overlap check: the target's live-tail splice reuses its per-target figures; the rest are made up.
  const srng = makeRng(sc.seed ^ 0x5911ce);
  const end = (b: string): Month => (b === "sourceEnd" ? "2026-10" : b);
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

  const macroWin = win(CONFIG.macroOutcomes.window.start, addMonths(D, -CONFIG.macroOutcomes.window.endLag));
  const reliability = (shift: number) =>
    Array.from({ length: 10 }, (_, k) => ({ bin: `${k * 10}–${(k + 1) * 10}%`, p: r2(k / 10 + 0.05), freq: r2(clamp(k / 10 + 0.05 + shift * (rng.uniform() - 0.5), 0, 1)), n: 10 + Math.floor(60 * rng.uniform()) }));
  const recOnsets = ["1980", "1981", "1990", "2001", "2007", "2020"];
  const macro = [
    { id: "rec" as const, dBrier: now.macro.rec.dBrier, pct: 38.5, pPen: now.macro.rec.pPen, pHolm: 1, loro: recOnsets.map((left) => ({ left, dBrier: r3(-0.004 + 0.006 * rng.uniform()) })), reliability: reliability(0.2) },
    { id: "inf" as const, dBrier: now.macro.inf.dBrier, pct: now.macro.inf.supported ? 99.8 : 79.2, pPen: now.macro.inf.pPen, pHolm: r3(Math.min(1, now.macro.inf.pPen * 2)), loro: [], reliability: reliability(0.1) },
  ];

  const pricing = now.pricing.map((p) => ({ id: p.id, icU: p.badge ? 0.071 : 0.018, pct: p.badge ? 99.7 : 71.3, pPen: p.pPen, pHolm: r3(Math.min(1, p.pPen * 3)), oosRmseDataOnly: p.unit === "bp" ? 92 : 0.42, convergenceShare: p.convergenceShare }));

  const calibration = REGIME_AXES.map((axis, k) => ({
    axis,
    slope: sc.id === "no-call" && axis === "i_mom" ? 1.46 : r2(0.85 + 0.1 * k),
    bins: Array.from({ length: 5 }, (_, b) => ({ p: r2(0.1 + 0.2 * b), freq: r2(clamp(0.1 + 0.2 * b + 0.08 * (rng.uniform() - 0.5), 0, 1)), n: 40 + Math.floor(80 * rng.uniform()) })),
  }));

  const powerTests = ["ladder rung 1", "ladder rung 2", "ladder rung 3", "ladder rung 4", "single target (WY)", "macro REC", "pricing"];
  const power = powerTests.flatMap((test, k) =>
    CONFIG.evaluation.power.rhos.map((rho) => ({ test, rho, power: r2(clamp(1 / (1 + Math.exp(-(rho - (0.05 + 0.012 * k)) * 70)), 0, 1)) })),
  );
  const mde = Object.fromEntries(powerTests.map((test) => [test, power.find((p) => p.test === test && p.power >= CONFIG.evaluation.power.mdePower)?.rho ?? null]));

  const se = CONFIG.statisticsExamined;
  const dataDepth: RegimeRecord["dataDepth"] = [
    { input: "Industrial production (ALFRED)", first: "1919-01", lag: "D−1", vintage: "alfred" },
    { input: "Nonfarm payrolls (ALFRED)", first: "1939-01", lag: "D−1", vintage: "alfred" },
    { input: "Unemployment rate (ALFRED)", first: "1948-01", lag: "D−1", vintage: "alfred" },
    { input: "CPI and core CPI (NSA)", first: "1957-01", lag: "D−1", vintage: "nsa-unrevised" },
    { input: "Fed funds, Treasury and Moody's yields", first: "1954-07", lag: "D", vintage: "market" },
    { input: "Shiller price", first: "1871-01", lag: "D", vintage: "market" },
    { input: "Shiller earnings", first: "1871-01", lag: "D−6", vintage: "market" },
    { input: "Growth warm-up before the first vintages", first: "1954-01", lag: "D−1", vintage: "pseudo" },
  ];

  return {
    meta: {
      inputsSha256: sha256(`synthetic fixture inputs: ${sc.id}`),
      configSha256: CONFIG_SHA256,
      version: CONFIG.version,
      draws: [mainDraws, win(CONFIG.evaluation.windows.rung4.start, lastEval), macroWin],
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
    chance: {
      rawPasses: now.verdict.chance.rawPasses,
      rawExpected: [1.6, 0, 4],
      watch: now.watch.length,
      watchExpected: [1.4, 0, 3],
      calls: now.calls.length,
      callsExpected: [0.5, 0, 2],
    },
    nullSize: ["ladder rung 1", "ladder rung 2", "ladder rung 3", "ladder rung 4", ...PRIMITIVE_TARGET_IDS.map((t) => `target ${t}`)].map((test, k) => ({ test, rejection5: r3(0.041 + 0.003 * (k % 7)) })),
    oldRuleCalibration: { nominal: 0.0124, placebo: 0.031 },
    statisticsExamined: { oldPage: 1118, pilots: se.pilots.total, v1: 31, total: se.total },
    variantLog: [{ version: CONFIG.version, date: "2026-12-21", change: "v1 configuration frozen before any return was read (synthetic fixture entry)", kSpec: CONFIG.specSearch.kSpec }],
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
  const history = RegimeHistorySchema.parse(buildHistory(sc));
  const now = RegimeNowSchema.parse(nowFor(sc, history));
  const record = RegimeRecordSchema.parse(recordFor(sc, history, now));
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
