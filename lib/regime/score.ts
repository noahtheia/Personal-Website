// Scores, the ladder's residualised increments, the pooled shrunk slope, call
// strength, drivers, triggers, hysteresis, strong-score spells, 80% ranges and
// sizes (owner I5; spec 4.2–4.8, 5.5 episode definition; config "forecast",
// "calls", "evaluation.episodes").
//
// STATE-ONLY part (built once per Precomputed variant, never re-run per
// draw): score inputs, c^k, RMS, ĉ^k, γ and x⊥ for rungs 2–3 (γ uses only
// ĉ^k and ĉ^{k−1}, so it is outcome-independent and identical in every draw),
// and ĉ^op for all 8 operative masks.
// OUTCOME-DEPENDENT part (called per outcome set by evaluate.ts): the pooled
// slope with shrinkage, call strength, hysteresis paths, spells.
//
// Conventions:
// - Score inputs per primitive target in COORD_TYPES order [G, I, P, TR, V]:
//   G = g_mom z, I = i_mom z, P = p_mom z, TR = derived.tr[a], V = vSign·z of
//   the target's vCoord (config targets: AU uses −v_bond); a zero sign or a
//   missing vCoord drops the type. Signs from CONFIG targets[a].signs.
// - c^k_a(t) = Σ_{j∈J_k} s_aj·input_j(t) / n^k_a; NaN if any input with a
//   nonzero sign is NaN; n^k_a = nonzero signs in J_k (a target with n = 0 in
//   a rung has c = 0 there, e.g. none in v1). The sum always runs in
//   COORD_TYPES order, so equal type sets give bit-identical scores (mask 1 ≡
//   rung 1, mask 3 ≡ rung 2, mask 7 ≡ rung 3).
// - RMS_{s≤t}: expanding uncentred RMS over finite values from the first
//   finite one, NaN until forecast.score.rmsMinCount values; ĉ = c / RMS.
// - γ_a(t) = Σ_{s≤t−1} ĉ^k ĉ^{k−1} / Σ_{s≤t−1} (ĉ^{k−1})² over months with
//   both finite, NaN until residualisation.gammaMinCount; x⊥ = ĉ^k − γ ĉ^{k−1}
//   (γ = 0 when that denominator is 0).
// - Operative mask bit 0 = rung 1 ({TR}), bit 1 = rung 2 ({G, I, P}), bit 2 =
//   rung 3 ({V}); ĉ^op uses the union of the types of the passing rungs with n
//   recomputed and its own RMS; mask 0 → ĉ^op ≡ 0. ZERO RULE: whenever n = 0
//   (mask 0, or a target with no nonzero sign among the mask's types: CD, SL,
//   CM, USD and INTL under mask 4 = {V}), c ≡ 0 and ĉ ≡ 0 where its inputs
//   would be defined, never c / RMS = 0/0 = NaN. The same rule holds for any
//   ĉ = c / RMS with RMS = 0, and for callStrength: an identically zero
//   forecast has s = 0. Otherwise f ≡ 0 gives s = NaN, which the schemas
//   (targets[].s, log s: finiteNum) reject, and validation would keep the
//   previous files indefinitely.
//   Precisely (I5): with n = 0, c(t) = 0 wherever every input of the target
//   with a nonzero sign (any of the five types) is finite, NaN elsewhere (no
//   score for a target before its own inputs exist); and wherever x(t) is
//   finite and every finite x(s ≤ t) so far is 0, x(t)/RMS(t) is 0 whatever
//   the count (ĉ and s alike).
// - Walk-forward decision months start at evaluation.windows.walkForwardFrom
//   (1964-01): slopes sum over decision months s ≥ walkForwardFrom.
//   pooledSlope and range80 receive no calendar: their Vecs are on an engine
//   calendar (engineCalendar(D), which always starts at engineStart()), so
//   walkForwardFrom is the fixed index WALK_FORWARD_FROM.
//
// Choices where the contract is silent (I5, reported to the integrator):
// - Hysteresis is direction-aware: the lower bar (calls.hysteresis) applies
//   only when the previous month was a call in the same direction (the sign of
//   s); a reversal needs calls.enter like a new call. The seed's direction is
//   the sign of s(from − 1) (of s(from) when that is not finite).
// - Triggers keep at most one move per coordinate (its smallest |Δz| among
//   the requested effects), so the two shown name two different levers.
//   Drop and qualify apply only where meaningful (drop: |s| > dropLevel;
//   qualify: |s| < enter); flip needs f12 ≠ 0. Closed-form moves are not
//   clipped at ±robustZ.clip (the spec formula); the rung-4 scan does not clip
//   the moved coordinate either.
// - The rung-4 scan computes f12(δ) = f12 + b12·Δĉ^op(δ) + (A(δ) − A(0)) with
//   A from analog.analogRowAt rows on the moved state (λ from that row; pool
//   months with w > 0 and e12 not NaN, the loop of analog.contextTilts, so the
//   unmoved row gives the engine's A(t) bit for bit and the scan is exact at
//   δ = 0). Rows are cached per (matrix, t, coordinate, δ)
//   and shared by every target (WeakMap on the StateMatrix).
// - callRecord counts only call spells with at least one complete 12-month
//   window (an open call has no outcome yet); "its months" are the called
//   months of the spell.

import { CONFIG, coordForType, target as targetConfig } from "./config.ts";
import { analogRowAt, type StateMatrix } from "./analog.ts";
import { engineStart, monthAbbr, nanVec, N_PRIMITIVE, TARGET_INDEX } from "./engine-types.ts";
import type { AnalogWeights, EpisodeSpell, Flags, Grade, NativeMove, Range, ScoreBook, StatePanel, TargetDerived, Trigger, Vec, WhyLine } from "./engine-types.ts";
import { COORD_BLOCK, COORD_IDS, COORD_TYPES, PRIMITIVE_TARGET_IDS } from "./ids.ts";
import { quantile } from "./linalg.ts";
import { monthDiff } from "./months.ts";
import { whyChip } from "./regimes.ts";
import { trNative, trNativeMove } from "./returns.ts";
import { nativeReading, zMoveToNative } from "./state.ts";
import type { CoordId, CoordType, PrimitiveTargetId, TargetId } from "./types.ts";

const FC = CONFIG.forecast;
const TRIG = FC.triggers;
const EPISODES = CONFIG.evaluation.episodes;
const CALLS = CONFIG.calls;

/** Index of evaluation.windows.walkForwardFrom on every engine calendar (they all start at engineStart()). */
export const WALK_FORWARD_FROM = Math.max(0, monthDiff(engineStart(), CONFIG.evaluation.windows.walkForwardFrom));

/** Position of each coordinate type in a sign vector / score-input list (COORD_TYPES order). */
const TYPE_INDEX = Object.fromEntries(COORD_TYPES.map((t, i) => [t, i])) as Record<CoordType, number>;

/** The display horizon (12 months): b_12, f12, tilts and realised windows. */
const H12 = FC.displayHorizon;

type Effect = "flip" | "drop" | "qualify";
type Lever = CoordId | "TR";

const fin = Number.isFinite;

function signOf(x: number): -1 | 0 | 1 {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}

function signsOf(a: PrimitiveTargetId): readonly number[] {
  const s = targetConfig(a).signs;
  if (!s) throw new Error(`target ${a} has no sign vector`);
  return s;
}

// ================================================================ state-only scores

/** Score inputs of one primitive target in COORD_TYPES order (z units, V already multiplied by vSign); NaN vectors for types the target does not use. */
export function scoreInputs(panel: StatePanel, derived: TargetDerived, a: PrimitiveTargetId): Vec[] {
  const cfg = targetConfig(a);
  const signs = signsOf(a);
  const n = panel.cal.n;
  const ai = TARGET_INDEX[a];
  return COORD_TYPES.map((type, j) => {
    if (signs[j] === 0) return nanVec(n);
    if (type === "TR") {
      const tr = derived.tr[ai];
      if (!tr || tr.length !== n) throw new Error(`derived.tr[${a}] does not match the panel calendar (${tr?.length} vs ${n})`);
      return tr;
    }
    const coord = coordForType(cfg, type);
    if (!coord) return nanVec(n);
    const z = panel.z[coord];
    if (type !== "V") return z;
    if (cfg.vSign === 0) return nanVec(n);
    const out = new Float64Array(n);
    for (let t = 0; t < n; t++) out[t] = cfg.vSign * z[t];
    return out;
  });
}

/** c(t) = Σ_{j∈types} s_j·input_j(t) / n with n = nonzero signs among types. */
export function linearScore(inputs: readonly Vec[], signs: readonly number[], types: readonly CoordType[]): { c: Vec; n: number } {
  const len = inputs.length ? inputs[0].length : 0;
  const used: number[] = [];
  const all: number[] = [];
  for (let j = 0; j < COORD_TYPES.length; j++) {
    if (!signs[j]) continue;
    all.push(j);
    if (types.includes(COORD_TYPES[j])) used.push(j);
  }
  const n = used.length;
  const c = new Float64Array(len);
  if (n === 0) {
    // ZERO RULE: c ≡ 0 where the target's inputs are defined.
    for (let t = 0; t < len; t++) {
      let ok = true;
      for (const j of all) if (!fin(inputs[j][t])) ok = false;
      c[t] = ok ? 0 : NaN;
    }
    return { c, n: 0 };
  }
  for (let t = 0; t < len; t++) {
    let s = 0;
    let ok = true;
    for (const j of used) {
      const v = inputs[j][t];
      if (!fin(v)) {
        ok = false;
        break;
      }
      s += signs[j] * v;
    }
    c[t] = ok ? s / n : NaN;
  }
  return { c, n };
}

/** Expanding uncentred RMS over finite values (s ≤ t), NaN until minCount values. */
export function expandingRms(x: Vec, minCount: number): Vec {
  const out = nanVec(x.length);
  let ss = 0;
  let k = 0;
  for (let t = 0; t < x.length; t++) {
    const v = x[t];
    if (fin(v)) {
      ss += v * v;
      k++;
    }
    if (k > 0 && k >= minCount) out[t] = Math.sqrt(ss / k);
  }
  return out;
}

/** x(t)/rms(t) with the ZERO RULE: 0 where x(t) is finite and every finite x(s ≤ t) is 0; NaN where x(t) is NaN or rms(t) is not positive. */
function scaleByRms(x: Vec, rms: Vec, out?: Vec): Vec {
  const res = out ?? new Float64Array(x.length);
  let ss = 0;
  for (let t = 0; t < x.length; t++) {
    const v = x[t];
    if (!fin(v)) {
      res[t] = NaN;
      continue;
    }
    ss += v * v;
    const r = rms[t];
    res[t] = ss === 0 ? 0 : r > 0 ? v / r : NaN;
  }
  return res;
}

/** x⊥(t) = x(t) − γ(t)·base(t), γ(t) = Σ_{s≤t−1} x·base / Σ_{s≤t−1} base² (months with both finite), NaN until minCount pairs. */
export function residualise(x: Vec, base: Vec, minCount: number): { perp: Vec; gamma: Vec } {
  const n = x.length;
  const perp = nanVec(n);
  const gamma = nanVec(n);
  let sxb = 0;
  let sbb = 0;
  let k = 0;
  for (let t = 0; t < n; t++) {
    const xv = x[t];
    const bv = base[t];
    if (k > 0 && k >= minCount) {
      const g = sbb > 0 ? sxb / sbb : 0;
      gamma[t] = g;
      if (fin(xv) && fin(bv)) perp[t] = xv - g * bv;
    }
    if (fin(xv) && fin(bv)) {
      sxb += xv * bv;
      sbb += bv * bv;
      k++;
    }
  }
  return { perp, gamma };
}

/** Linear rung k's coordinate types J_k (config forecast.rungs), in COORD_TYPES order. */
function rungTypes(k: 1 | 2 | 3): CoordType[] {
  const r = FC.rungs.find((x) => x.rung === k && x.kind === "linear");
  if (!r) throw new Error(`config forecast.rungs has no linear rung ${k}`);
  return COORD_TYPES.filter((t) => r.types.includes(t));
}

/** The types each linear rung adds to the one below (bit b of a mask ↔ rung b + 1). */
const RUNG_INCREMENTS: readonly CoordType[][] = ([1, 2, 3] as const).map((k) => {
  const prev = k > 1 ? rungTypes((k - 1) as 1 | 2) : [];
  return rungTypes(k).filter((t) => !prev.includes(t));
});

/** Operative bitmask from the passing ladder rungs (rung 4 ignored here). */
export function operativeMask(rungs: readonly number[]): number {
  let m = 0;
  for (const r of rungs) if (r >= 1 && r <= 3) m |= 1 << (r - 1);
  return m;
}

/** The coordinate types of an operative mask (COORD_TYPES order). */
export function maskTypes(mask: number): CoordType[] {
  const set = new Set<CoordType>();
  for (let b = 0; b < RUNG_INCREMENTS.length; b++) if (mask & (1 << b)) for (const t of RUNG_INCREMENTS[b]) set.add(t);
  return COORD_TYPES.filter((t) => set.has(t));
}

/** The STATE-ONLY score book for all primitive targets (see the header). */
export function buildScoreBook(panel: StatePanel, derived: TargetDerived): ScoreBook {
  const rmsMin = FC.score.rmsMinCount;
  const gammaMin = FC.residualisation.gammaMinCount;
  const c: Vec[][] = [[], [], []];
  const rmsC: Vec[][] = [[], [], []];
  const cHat: Vec[][] = [[], [], []];
  const n: number[][] = [[], [], []];
  const xPerp: Vec[][] = [[], []];
  const gamma: Vec[][] = [[], []];
  const cOp: Vec[][] = Array.from({ length: 8 }, () => []);
  const rmsOp: Vec[][] = Array.from({ length: 8 }, () => []);
  const nOp: number[][] = Array.from({ length: 8 }, () => []);
  const inputs: Vec[][] = [];
  for (const a of PRIMITIVE_TARGET_IDS) {
    const inp = scoreInputs(panel, derived, a);
    inputs.push(inp);
    const signs = signsOf(a);
    const memo = new Map<string, { c: Vec; rms: Vec; cHat: Vec; n: number }>();
    const scoreFor = (types: readonly CoordType[]) => {
      const key = types.join(",");
      let r = memo.get(key);
      if (!r) {
        const lin = linearScore(inp, signs, types);
        const rms = expandingRms(lin.c, rmsMin);
        r = { c: lin.c, rms, cHat: scaleByRms(lin.c, rms), n: lin.n };
        memo.set(key, r);
      }
      return r;
    };
    for (const k of [1, 2, 3] as const) {
      const r = scoreFor(rungTypes(k));
      c[k - 1].push(r.c);
      rmsC[k - 1].push(r.rms);
      cHat[k - 1].push(r.cHat);
      n[k - 1].push(r.n);
    }
    for (const k of [2, 3] as const) {
      const ai = cHat[k - 1].length - 1;
      const res = residualise(cHat[k - 1][ai], cHat[k - 2][ai], gammaMin);
      xPerp[k - 2].push(res.perp);
      gamma[k - 2].push(res.gamma);
    }
    for (let mask = 0; mask < 8; mask++) {
      const r = scoreFor(maskTypes(mask));
      cOp[mask].push(r.cHat);
      rmsOp[mask].push(r.rms);
      nOp[mask].push(r.n);
    }
  }
  return { c, rmsC, cHat, n, xPerp, gamma, cOp, rmsOp, nOp, inputs };
}

// ================================================================ the pooled slope and call strength (outcome-dependent)

/**
 * The pooled shrunk slope b_h(t) for every t in [from, to] (spec 4.3):
 * running sums over primitive targets a and decision months s ∈
 * [walkForwardFrom, t − h] with cHat[a](s) and y[a](s) finite: Sxy = Σ ĉy,
 * Sxx = Σ ĉ², Syy = Σ y², N. b = Sxy/Sxx once N ≥ minPooledTargetMonths
 * (else NaN); residual sd = √((Syy − Sxy²/Sxx)/(N − 1)); t_b = b·√Sxx/sd/√h;
 * b ← b·max(0, 1 − 1/t_b²); b ← max(b, 0). O(1) per month after the first
 * (add the months s = t − h each step). Writes into out when given (no
 * allocation per draw). y may be a draw-mapped outcome.
 * (I5: only out[from..to] is written; a new vector is NaN elsewhere. Sxx = 0
 * gives b = 0, the ZERO RULE. Months are added month by month in calendar
 * order, targets in index order, so b(t) is bit-identical whatever the range.)
 */
export function pooledSlope(cHat: readonly Vec[], y: readonly Vec[], h: number, range: Range, out?: Vec): Vec {
  const len = cHat.length ? cHat[0].length : 0;
  const res = out ?? nanVec(len);
  const [from, to] = range;
  if (from > to) return res;
  const nA = Math.min(N_PRIMITIVE, cHat.length, y.length);
  const minN = FC.slope.minPooledTargetMonths;
  const floor = FC.slope.floor;
  const sqrtH = Math.sqrt(h);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  let N = 0;
  let next = WALK_FORWARD_FROM;
  for (let t = from; t <= to; t++) {
    const last = t - h;
    for (; next <= last; next++) {
      for (let a = 0; a < nA; a++) {
        const x = cHat[a][next];
        const v = y[a][next];
        if (fin(x) && fin(v)) {
          sxy += x * v;
          sxx += x * x;
          syy += v * v;
          N++;
        }
      }
    }
    if (N < minN) {
      res[t] = NaN;
      continue;
    }
    let b = 0;
    if (sxx > 0) {
      b = sxy / sxx;
      const rss = Math.max(0, syy - (sxy * sxy) / sxx);
      const sd = Math.sqrt(rss / (N - 1));
      const tb = (b * Math.sqrt(sxx)) / sd / sqrtH;
      const t2 = tb * tb;
      b = t2 > 1 ? b * (1 - 1 / t2) : 0;
    }
    res[t] = Math.max(b, floor);
  }
  return res;
}

/** s(t) = f12(t) / RMS_{u≤t}(f12(u)) over finite f12 from its first value, NaN until forecast.callStrength.rmsMinCount values; s(t) = 0 where that RMS is 0 (identically zero forecast so far; header ZERO RULE). Writes into out when given. */
export function callStrength(f12: Vec, out?: Vec): Vec {
  const res = out ?? new Float64Array(f12.length);
  const min = FC.callStrength.rmsMinCount;
  let ss = 0;
  let k = 0;
  for (let t = 0; t < f12.length; t++) {
    const v = f12[t];
    if (!fin(v)) {
      res[t] = NaN;
      continue;
    }
    ss += v * v;
    k++;
    res[t] = ss === 0 ? 0 : k >= min ? v / Math.sqrt(ss / k) : NaN;
  }
  return res;
}

/** 100·f·σ·√h (pp over h months). */
export function tiltPp(f: number, sigma: number, h: number): number {
  return 100 * f * sigma * Math.sqrt(h);
}

/** 100·h·m (pp over h months). */
export function normalPp(m: number, h: number): number {
  return 100 * h * m;
}

// ================================================================ drivers

/**
 * The linear contributions of target a at t in ĉ^op units (spec 4.6): one per
 * type of the mask with a nonzero sign, s_aj·input_j / n_op / RMS_op, in
 * COORD_TYPES order; they sum to ĉ^op_a(t). [] when n_op = 0 or ĉ^op(t) is not
 * finite; every value 0 when ĉ^op(t) is 0 by the ZERO RULE (RMS_op 0 or
 * missing with an all-zero history).
 */
export function contributionParts(scores: ScoreBook, a: PrimitiveTargetId, t: number, mask: number): { type: CoordType; value: number }[] {
  const ai = TARGET_INDEX[a];
  const n = scores.nOp[mask][ai];
  const cop = scores.cOp[mask][ai][t];
  if (n === 0 || !fin(cop)) return [];
  const rms = scores.rmsOp[mask][ai][t];
  const signs = signsOf(a);
  const inputs = scores.inputs[ai];
  const out: { type: CoordType; value: number }[] = [];
  for (const type of maskTypes(mask)) {
    const j = TYPE_INDEX[type];
    if (!signs[j]) continue;
    out.push({ type, value: rms > 0 ? (signs[j] * inputs[j][t]) / n / rms : 0 });
  }
  return out;
}

/** "Trend · rising" / "Trend · falling" (TR driver lines) by the sign of the 12-month return (≥ 0 rising). */
export function trendChip(trRaw: number): string {
  return trRaw < 0 ? "Trend · falling" : "Trend · rising";
}

/**
 * The linear driver lines of target a at t (spec 4.6): one per type in the
 * operative mask with a nonzero sign: contribution in ĉ units = s_aj·input_j /
 * n_op / RMS_op, in pp ×100·b_12(t)·σ_a(t)·√12; lines sum to the linear part of
 * tiltPp12. Line text:
 * - G/I/P/V: block = the coordinate's block (V: coord "V", block
 *   "valuation"), chip = regimes.whyChip(block, z), native = the coordinate's
 *   reading (state.nativeReading), obsMonth = its main observation month;
 * - TR: coord "TR", block "trend", chip "Trend · rising" / "Trend · falling"
 *   by the sign of trRaw, native = returns.trNative.
 * Ordered by |pp| descending. The caller picks 3–5 for a card (lines [3, 5]
 * of config forecast.drivers) and keeps all for the target row. pp at full
 * precision.
 * (I5: z for whyChip is the coordinate's own z, for V the vCoord's z before
 * vSign; [] when b12·σ is not finite or ĉ^op(t) is missing.)
 */
export function contributions(args: { a: PrimitiveTargetId; t: number; mask: number; scores: ScoreBook; b12: number; sigma: number; panel: StatePanel; derived: TargetDerived }): WhyLine[] {
  const { a, t, mask, scores, b12, sigma, panel, derived } = args;
  const scale = tiltPp(b12, sigma, H12);
  if (!fin(scale)) return [];
  const cfg = targetConfig(a);
  const ai = TARGET_INDEX[a];
  const lines: WhyLine[] = [];
  for (const part of contributionParts(scores, a, t, mask)) {
    const pp = part.value * scale;
    if (part.type === "TR") {
      const tr = trNative(derived, a, t, panel.cal);
      lines.push({ block: "trend", chip: trendChip(derived.trRaw[ai][t]), coord: "TR", native: tr.text, obsMonth: tr.obsMonth, pp });
      continue;
    }
    const coord = coordForType(cfg, part.type);
    if (!coord) continue;
    const block = part.type === "V" ? "valuation" : COORD_BLOCK[coord];
    const nat = nativeReading(panel, coord, t);
    lines.push({ block, chip: whyChip(block, panel.z[coord][t]), coord: part.type === "V" ? "V" : coord, native: nat.text, obsMonth: nat.obsMonth, pp });
  }
  return lines.sort((x, y) => Math.abs(y.pp) - Math.abs(x.pp));
}

/**
 * EQ_DUR driver lines: EQ's lines followed by DUR's with pp negated and the
 * chip prefixed by the leg's label ("US equities · ", "7–10y Treasuries · "),
 * so they sum to the spread's linear tilt (schema TargetRow).
 * (I5: labels from the config targets of EQ_DUR's derived legs.)
 */
export function spreadContributions(eq: readonly WhyLine[], dur: readonly WhyLine[]): WhyLine[] {
  const legs = targetConfig("EQ_DUR").derived;
  const longLabel = targetConfig(legs?.long ?? "EQ").label;
  const shortLabel = targetConfig(legs?.short ?? "DUR").label;
  return [...eq.map((l) => ({ ...l, chip: `${longLabel} · ${l.chip}` })), ...dur.map((l) => ({ ...l, chip: `${shortLabel} · ${l.chip}`, pp: 0 - l.pp }))];
}

// ================================================================ triggers

/**
 * ∂f12/∂z of the linear part per lever (spec 4.6, closed form): for each type
 * of the mask with s_aj ≠ 0, the coordinate it reads (TR for the own trend,
 * the vCoord for V) and β = b12·s_aj·(vSign for V)/(n_op·RMS_op(t)). [] when
 * n_op = 0 or RMS_op(t) is not positive (no linear lever).
 */
export function linearSensitivities(scores: ScoreBook, a: PrimitiveTargetId, t: number, mask: number, b12: number): { coord: Lever; beta: number }[] {
  const ai = TARGET_INDEX[a];
  const n = scores.nOp[mask][ai];
  const rms = scores.rmsOp[mask][ai][t];
  if (n === 0 || !(rms > 0) || !fin(b12)) return [];
  const cfg = targetConfig(a);
  const signs = signsOf(a);
  const out: { coord: Lever; beta: number }[] = [];
  for (const type of maskTypes(mask)) {
    const j = TYPE_INDEX[type];
    if (!signs[j]) continue;
    const coord = type === "TR" ? "TR" : coordForType(cfg, type);
    if (!coord) continue;
    const v = type === "V" ? cfg.vSign : 1;
    out.push({ coord, beta: (b12 * signs[j] * v) / (n * rms) });
  }
  return out;
}

/** Direction of a forecast for drop/qualify (+1 at 0). */
function dirOf(f: number): 1 | -1 {
  return f < 0 ? -1 : 1;
}

/**
 * Closed-form Δz of one effect for a linear lever β (spec 4.6), f12 and RMS_f
 * held: flip −f12/β (f12 → 0); drop (dropLevel·dir·RMS_f − f12)/β (|s| →
 * dropLevel); qualify (enter·dir·RMS_f − f12)/β (|s| → calls.enter); dir =
 * sign(f12) (+1 at 0). NaN when the effect does not apply: β = 0, flip at f12 =
 * 0, drop when |s| ≤ dropLevel, qualify when |s| ≥ enter, RMS_f not positive.
 */
export function closedFormDz(effect: Effect, f12: number, rmsF: number, beta: number): number {
  if (!fin(f12) || !fin(beta) || beta === 0) return NaN;
  if (effect === "flip") return f12 === 0 ? NaN : -f12 / beta;
  if (!(rmsF > 0)) return NaN;
  const s = Math.abs(f12) / rmsF;
  const dir = dirOf(f12);
  if (effect === "drop") return s > TRIG.dropLevel ? (TRIG.dropLevel * dir * rmsF - f12) / beta : NaN;
  return s < CALLS.enter ? (CALLS.enter * dir * rmsF - f12) / beta : NaN;
}

/** Whether a moved forecast f achieves the effect relative to f0 (scan rule): flip = sign change (or 0); drop = s·dir < dropLevel; qualify = s·dir ≥ enter. */
function achieves(effect: Effect, f0: number, rmsF: number, f: number): boolean {
  if (!fin(f)) return false;
  if (effect === "flip") return f * signOf(f0) <= 0;
  const s = (f / rmsF) * dirOf(f0);
  return effect === "drop" ? s < TRIG.dropLevel : s >= CALLS.enter;
}

/** Whether the effect applies at the current forecast (same conditions as closedFormDz). */
function applies(effect: Effect, f0: number, rmsF: number): boolean {
  if (!fin(f0)) return false;
  if (effect === "flip") return f0 !== 0;
  if (!(rmsF > 0)) return false;
  const s = Math.abs(f0) / rmsF;
  return effect === "drop" ? s > TRIG.dropLevel : s < CALLS.enter;
}

/** One candidate trigger move: the lever (a state coordinate or TR), the effect and Δz on the lever's own z. */
export type TriggerMove = { coord: CoordId | "TR"; effect: "flip" | "drop" | "qualify"; dz: number };
type Move = TriggerMove;

/** Integer grid steps k (δ = k·scanStep) inside scanRange, k ≠ 0, smallest |δ| first, + before −. */
const SCAN_STEPS: readonly number[] = (() => {
  const [lo, hi] = TRIG.scanRange;
  const step = TRIG.scanStep;
  const ks: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k <= Math.floor(hi / step + 1e-9); k++) if (k !== 0) ks.push(k);
  return ks.sort((x, y) => Math.abs(x) - Math.abs(y) || y - x);
})();

type AnalogRow = NonNullable<ReturnType<typeof analogRowAt>>;
const ROW_CACHE = new WeakMap<StateMatrix, Map<string, AnalogRow | null>>();

/** analogRowAt for the state at t with column col moved by k·scanStep (col < 0 or k = 0: unmoved), cached per matrix and shared by every target. */
function cachedRow(m: StateMatrix, t: number, col: number, k: number): AnalogRow | null {
  let map = ROW_CACHE.get(m);
  if (!map) {
    map = new Map();
    ROW_CACHE.set(m, map);
  }
  const key = col < 0 || k === 0 ? `${t}` : `${t}:${col}:${k}`;
  const hit = map.get(key);
  if (hit !== undefined) return hit;
  const x = Float64Array.from(m.data.subarray(t * m.dims, (t + 1) * m.dims));
  if (col >= 0 && k !== 0) x[col] += k * TRIG.scanStep;
  const row = analogRowAt(x, m, t);
  map.set(key, row);
  return row;
}

/**
 * The regime-context tilt of one weight row: λ·[Σ w e / Σ w − mean e] over pool
 * months with w > 0 (the full-state months) and e not NaN. Same loop and
 * summation order as analog.contextTilts, so the unmoved row reproduces the
 * engine's A(t) bit for bit.
 */
function tiltFromRow(row: AnalogRow, e: Vec): number {
  let sw = 0;
  let swe = 0;
  let se = 0;
  let ne = 0;
  for (let j = 0; j < row.w.length; j++) {
    const w = row.w[j];
    if (!(w > 0)) continue;
    const v = e[row.p0 + j];
    if (v !== v) continue;
    sw += w;
    swe += w * v;
    se += v;
    ne++;
  }
  return ne > 0 ? row.lambda * (swe / sw - se / ne) : NaN;
}

/** Arguments of triggers (and of each leg of spreadTriggers). */
export type TriggerArgs = {
  a: PrimitiveTargetId;
  t: number;
  effects: readonly ("flip" | "drop" | "qualify")[];
  mask: number;
  rung4: boolean;
  scores: ScoreBook;
  b12: number;
  f12: number;
  rmsF: number;
  sigma: number;
  e12: Vec | null;
  weights: AnalogWeights | null;
  matrix: StateMatrix | null;
  panel: StatePanel;
  derived: TargetDerived;
  runDate: string;
};

/**
 * Per-leg change of f12 when a lever moves by grid step k (δ = k·scanStep):
 * the linear part β·δ plus, when rung 4 is operative and the analog row
 * exists, A(δ) − A(0). null when rung 4 is operative but cannot be scanned
 * (no matrix, e12 or weight row at t): the caller falls back to the closed form.
 */
function legDelta(args: TriggerArgs): ((lever: Lever, k: number) => number) | null {
  const betas = new Map(linearSensitivities(args.scores, args.a, args.t, args.mask, args.b12).map((x) => [x.coord, x.beta]));
  const { matrix, e12, t } = args;
  if (!matrix || !e12 || !matrix.full[t]) return null;
  const row0 = cachedRow(matrix, t, -1, 0);
  const A0 = row0 ? tiltFromRow(row0, e12) : NaN;
  if (!fin(A0)) return null;
  return (lever, k) => {
    const delta = k * TRIG.scanStep;
    let df = (betas.get(lever) ?? 0) * delta;
    if (lever !== "TR") {
      const row = cachedRow(matrix, t, COORD_IDS.indexOf(lever), k);
      const A = row ? tiltFromRow(row, e12) : NaN;
      if (!fin(A)) return NaN;
      df += A - A0;
    }
    return df;
  };
}

/** Closed-form moves for every lever and requested effect. */
function closedMoves(levers: readonly { coord: Lever; beta: number }[], f0: number, rmsF: number, effects: readonly Effect[]): Move[] {
  const out: Move[] = [];
  for (const { coord, beta } of levers) {
    for (const effect of effects) {
      const dz = closedFormDz(effect, f0, rmsF, beta);
      if (fin(dz)) out.push({ coord, effect, dz });
    }
  }
  return out;
}

/** Scan moves: per lever, the first grid δ (smallest |δ| first) achieving each requested effect. */
function scanMoves(levers: readonly Lever[], deltaF: (lever: Lever, k: number) => number, f0: number, rmsF: number, effects: readonly Effect[]): Move[] {
  const out: Move[] = [];
  const wanted = effects.filter((e) => applies(e, f0, rmsF));
  if (!wanted.length) return out;
  for (const lever of levers) {
    const pending = new Set(wanted);
    for (const k of SCAN_STEPS) {
      const df = deltaF(lever, k);
      if (!fin(df)) continue;
      const f = f0 + df;
      for (const effect of [...pending]) {
        if (achieves(effect, f0, rmsF, f)) {
          out.push({ coord: lever, effect, dz: k * TRIG.scanStep });
          pending.delete(effect);
        }
      }
      if (!pending.size) break;
    }
  }
  return out;
}

const EFFECT_ORDER: Record<Effect, number> = { flip: 0, drop: 1, qualify: 2 };
const LEVER_ORDER = (l: Lever): number => (l === "TR" ? -1 : COORD_IDS.indexOf(l));

/** At most TRIG.max moves with |Δz| ≤ maxAbsDz, smallest first, one per coordinate; nearest = the smallest move beyond maxAbsDz, or null. */
function pickMoves(moves: readonly Move[]): { chosen: Move[]; nearest: Move | null } {
  const sorted = [...moves].sort((x, y) => Math.abs(x.dz) - Math.abs(y.dz) || LEVER_ORDER(x.coord) - LEVER_ORDER(y.coord) || EFFECT_ORDER[x.effect] - EFFECT_ORDER[y.effect]);
  const chosen: Move[] = [];
  const used = new Set<Lever>();
  let nearest: Move | null = null;
  for (const m of sorted) {
    if (Math.abs(m.dz) > TRIG.maxAbsDz) {
      if (!nearest) nearest = m;
      continue;
    }
    if (chosen.length >= TRIG.max || used.has(m.coord)) continue;
    chosen.push(m);
    used.add(m.coord);
  }
  return { chosen, nearest };
}

/** The native move of a lever (state.zMoveToNative, returns.trNativeMove for TR). */
function nativeMove(m: Move, ctx: { a: PrimitiveTargetId | null; t: number; panel: StatePanel; derived: TargetDerived; runDate: string }): NativeMove {
  if (m.coord === "TR") {
    if (!ctx.a) throw new Error("a TR move needs a primitive target");
    return trNativeMove(ctx.derived, ctx.a, m.dz, ctx.t, m.effect);
  }
  return zMoveToNative(ctx.panel, m.coord, m.dz, ctx.t, ctx.runDate);
}

/** A Trigger from a move: now = the lever's native reading (state coordinates with " (<obs month>)"), threshold = the move's text (" (→ neutral)" for a drop, which ends the call). */
function toTrigger(m: Move, ctx: { a: PrimitiveTargetId | null; t: number; panel: StatePanel; derived: TargetDerived; runDate: string }): Trigger {
  const move = nativeMove(m, ctx);
  let now: string;
  if (m.coord === "TR") {
    if (!ctx.a) throw new Error("a TR move needs a primitive target");
    now = trNative(ctx.derived, ctx.a, ctx.t, ctx.panel.cal).text;
  } else {
    const r = nativeReading(ctx.panel, m.coord, ctx.t);
    now = `${r.text} (${monthAbbr(r.obsMonth)})`;
  }
  return { coord: m.coord, now, threshold: m.effect === "drop" ? `${move.text} (→ neutral)` : move.text, effect: m.effect, nextRelease: move.nextRelease };
}

/**
 * Triggers for target a at t (spec 4.6; config forecast.triggers):
 * - rung 4 not operative (closed form, per coordinate type j with s_aj ≠ 0 in
 *   the mask): β_j = b12·s_aj/(n_op·RMS_op) (∂f12/∂z_j); flip Δz = −f12/β_j;
 *   drop Δz = (dropLevel·sign(s)·RMS_f(t) − f12)/β_j (|s| to 0.5); qualify
 *   (no-call card) Δz = (enter·sign(s)·RMS_f − f12)/β_j.
 * - rung 4 operative: for every coordinate (and TR), scan δ over scanRange in
 *   scanStep (smallest |δ| first), recomputing f12 = b12·ĉ^op(δ) +
 *   A12(δ) with analog.analogRowAt for the moved state (TR moves only the
 *   linear part; RMS_op and RMS_f held at their t values); the first δ that
 *   flips the sign / brings |s| below dropLevel / above enter.
 * Moves with |Δz| ≤ maxAbsDz are converted with state.zMoveToNative (or
 * returns.trNativeMove for TR) and returned smallest |Δz| first, at most max
 * per effect list requested. `now` = the coordinate's native reading text,
 * `threshold` = the NativeMove text with " (→ neutral)" style suffix where the
 * move ends the call. Returns also the nearest move beyond maxAbsDz (for the
 * "not close" sentence) or null.
 * (I5: Δz is on the moved coordinate's own z, so V levers carry vSign; at
 * most one trigger per coordinate; see the header for the scan details.)
 */
export function triggers(args: TriggerArgs): { triggers: Trigger[]; nearest: { coord: CoordId | "TR"; move: NativeMove } | null } {
  const { chosen, nearest } = triggerMoves(args);
  const ctx = { a: args.a, t: args.t, panel: args.panel, derived: args.derived, runDate: args.runDate };
  return {
    triggers: chosen.map((m) => toTrigger(m, ctx)),
    nearest: nearest ? { coord: nearest.coord, move: nativeMove(nearest, ctx) } : null,
  };
}

/**
 * The numeric part of triggers (no text): every candidate move (closed form,
 * or the rung-4 scan; Δz on the moved coordinate's z), the chosen ones (at
 * most forecast.triggers.max with |Δz| ≤ maxAbsDz, smallest first, one per
 * coordinate) and the nearest move beyond maxAbsDz. `scanned` says whether the
 * rung-4 scan ran (false: closed form, including the fallback when rung 4 is
 * operative but no analog row exists at t).
 */
export function triggerMoves(args: TriggerArgs): { moves: Move[]; chosen: Move[]; nearest: Move | null; scanned: boolean } {
  const { f12, rmsF } = args;
  if (!fin(f12)) return { moves: [], chosen: [], nearest: null, scanned: false };
  const delta = args.rung4 ? legDelta(args) : null;
  const moves = delta
    ? scanMoves([...COORD_IDS, "TR"], delta, f12, rmsF, args.effects)
    : closedMoves(linearSensitivities(args.scores, args.a, args.t, args.mask, args.b12), f12, rmsF, args.effects);
  return { moves, ...pickMoves(moves), scanned: delta !== null };
}

/**
 * EQ_DUR triggers: computed in pp space on the spread's tilt over the shared state coordinates (no TR, which differs by leg), same rules; [] when none within maxAbsDz.
 * (I5: legs[0] is the long leg (EQ), legs[1] the short leg (DUR). A state
 * coordinate moving by Δz changes the spread's standardised forecast by
 * (σ_EQ·Δf_EQ − σ_DUR·Δf_DUR)/σ_EQ_DUR, i.e. its pp tilt by the difference
 * of the legs' pp moves; closed form when the legs have no rung 4, else the
 * scan of both legs on the same moved state. Effects from legs[0].)
 */
export function spreadTriggers(args: { t: number; eqDur: { f12: number; rmsF: number; sigma: number }; legs: Parameters<typeof triggers>[0][] }): Trigger[] {
  const { chosen } = spreadTriggerMoves(args);
  if (!chosen.length) return [];
  const long = args.legs[0];
  const ctx = { a: null, t: args.t, panel: long.panel, derived: long.derived, runDate: long.runDate };
  return chosen.map((m) => toTrigger(m, ctx));
}

/** The numeric part of spreadTriggers (no text): candidate moves over the state coordinates and the chosen ones (same selection as triggerMoves). */
export function spreadTriggerMoves(args: { t: number; eqDur: { f12: number; rmsF: number; sigma: number }; legs: Parameters<typeof triggers>[0][] }): { moves: Move[]; chosen: Move[]; scanned: boolean } {
  const { t, eqDur, legs } = args;
  const none = { moves: [], chosen: [], scanned: false };
  if (legs.length !== 2 || !fin(eqDur.f12) || !(eqDur.sigma > 0)) return none;
  const [long, short] = legs;
  const weightOf = (leg: TriggerArgs, sign: number) => (sign * leg.sigma) / eqDur.sigma;
  const wL = weightOf(long, 1);
  const wS = weightOf(short, -1);
  if (!fin(wL) || !fin(wS)) return none;
  const effects = long.effects;
  let moves: Move[];
  const dL = long.rung4 ? legDelta(long) : null;
  const dS = short.rung4 ? legDelta(short) : null;
  const scanned = dL !== null && dS !== null;
  if (dL && dS) {
    const delta = (lever: Lever, k: number) => wL * dL(lever, k) + wS * dS(lever, k);
    moves = scanMoves(COORD_IDS, delta, eqDur.f12, eqDur.rmsF, effects);
  } else {
    const beta = new Map<Lever, number>();
    for (const [leg, w] of [
      [long, wL],
      [short, wS],
    ] as const) {
      for (const { coord, beta: b } of linearSensitivities(leg.scores, leg.a, t, leg.mask, leg.b12)) {
        if (coord === "TR") continue;
        beta.set(coord, (beta.get(coord) ?? 0) + w * b);
      }
    }
    const levers = COORD_IDS.filter((c) => beta.has(c)).map((c) => ({ coord: c as Lever, beta: beta.get(c) ?? 0 }));
    moves = closedMoves(levers, eqDur.f12, eqDur.rmsF, effects);
  }
  return { moves, chosen: pickMoves(moves).chosen, scanned };
}

// ================================================================ calls, spells, ranges, sizes

/**
 * The call path under hysteresis (spec 4.7 conditions 2–5, grade assumed to
 * allow a call): called(t) = cond(t) ∧ |s(t)| ≥ (called(t − 1) ? hysteresis :
 * enter) ∧ sign(f1(t)) = sign(f12(t)) ∧ !unusual(t) ∧ inputsOk(t), for t in
 * range; called(from − 1) = seed (the previous official month's call state for
 * the observed run at D, false for draws and history). Writes into out.
 * (I5: the hysteresis bar applies only to a call in the same direction (sign
 * of s); see the header. Coherence is skipped when calls.horizonCoherence is
 * false. Only out[from..to] is written; a new array is 0 elsewhere.)
 */
export function hysteresisPath(s: Vec, f1: Vec, f12: Vec, unusual: Flags, inputsOk: Flags, range: Range, seed: boolean, out?: Flags): Flags {
  const res = out ?? new Uint8Array(s.length);
  const [from, to] = range;
  if (from > to) return res;
  const coherence = CALLS.horizonCoherence;
  let prevDir = 0;
  if (seed) {
    const before = from > 0 ? s[from - 1] : NaN;
    prevDir = signOf(fin(before) ? before : s[from]);
  }
  for (let t = from; t <= to; t++) {
    const v = s[t];
    const d = signOf(v);
    const bar = prevDir !== 0 && prevDir === d ? CALLS.hysteresis : CALLS.enter;
    const coherent = !coherence || (fin(f1[t]) && fin(f12[t]) && Math.sign(f1[t]) === Math.sign(f12[t]));
    const call = fin(v) && d !== 0 && Math.abs(v) >= bar && coherent && !unusual[t] && inputsOk[t] !== 0;
    res[t] = call ? 1 : 0;
    prevDir = call ? d : 0;
  }
  return res;
}

/**
 * Strong-score spells (evaluation.episodes): months u in range with |s(u)| ≥
 * absS are "strong"; consecutive strong months of the same sign separated by
 * at most mergeGap non-strong months (and no strong month of the other sign)
 * form one spell [from, to] (first and last strong month); a spell is kept
 * when its strong-month count ≥ minLength (months = that count). In time
 * order.
 */
export function episodeSpells(s: Vec, range: Range): EpisodeSpell[] {
  const out: EpisodeSpell[] = [];
  const [from, to] = range;
  let cur: EpisodeSpell | null = null;
  const close = () => {
    if (cur && cur.months >= EPISODES.minLength) out.push(cur);
    cur = null;
  };
  for (let u = from; u <= to; u++) {
    const v = s[u];
    if (!fin(v) || Math.abs(v) < EPISODES.absS) continue;
    const sg: 1 | -1 = v > 0 ? 1 : -1;
    const c = cur as EpisodeSpell | null;
    if (c && c.sign === sg && u - c.to - 1 <= EPISODES.mergeGap) {
      c.to = u;
      c.months++;
    } else {
      close();
      cur = { from: u, to: u, sign: sg, months: 1 };
    }
  }
  close();
  return out;
}

/**
 * The 80% range at t (spec 4.5; config forecast.range80): the type-7
 * quantiles [0.1, 0.9] of realised 12-month excess returns in pp (realised[u]
 * = returns.realised12Pp, NaN unless the window closed by t) over decision
 * months u ≥ walkForwardFrom, u + 12 ≤ t, with |s(u) − s(t)| ≤ band; spells =
 * the number of distinct strong-score spells (any sign, episodeSpells over
 * the same months) containing at least one such u. range null when spells <
 * minSpells.
 * (I5: also null when s(t) is not finite or no month qualifies.)
 */
export function range80(s: Vec, realised: Vec, t: number, spells: readonly EpisodeSpell[]): { range: [number, number] | null; spells: number } {
  const cfg = FC.range80;
  const st = s[t];
  if (!fin(st)) return { range: null, spells: 0 };
  const vals: number[] = [];
  const months: number[] = [];
  for (let u = WALK_FORWARD_FROM; u + H12 <= t; u++) {
    const su = s[u];
    const r = realised[u];
    if (fin(su) && fin(r) && Math.abs(su - st) <= cfg.band) {
      vals.push(r);
      months.push(u);
    }
  }
  let count = 0;
  for (const sp of spells) {
    // months is ascending: the first band month ≥ sp.from decides.
    let lo = 0;
    let hi = months.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (months[mid] < sp.from) lo = mid + 1;
      else hi = mid;
    }
    if (lo < months.length && months[lo] <= sp.to) count++;
  }
  if (count < cfg.minSpells || !vals.length) return { range: null, spells: count };
  return { range: [quantile(vals, cfg.quantiles[0]), quantile(vals, cfg.quantiles[1])], spells: count };
}

/** Risk units by card kind and grade: call Strong 1, call Moderate 0.5, watch 0 (config calls.sizes). */
export function sizeUnits(kind: "call" | "watch", grade: Grade): 0 | 0.5 | 1 {
  const z = CALLS.sizes;
  const u = kind === "watch" ? z.watch : grade === "strong" ? z.strong : grade === "moderate" ? z.moderate : z.watch;
  return u as 0 | 0.5 | 1;
}

/** Approximate active weight in % of portfolio: units·trackingErrorPct·100/σ_annual% with σ_annual% = 100·σ_monthly·√12. (I5: 0 when units ≤ 0 or σ is not positive, so the schema's non-negative finite field holds.) */
export function activeWeightPct(units: number, sigmaMonthly: number): number {
  const annPct = 100 * sigmaMonthly * Math.sqrt(12);
  if (!(units > 0) || !(annPct > 0)) return 0;
  return (units * CALLS.riskUnit.trackingErrorPct * 100) / annPct;
}

/** 100·(Σ_{k=1..12} r(u + k) − 12·m(u)): the realised 12-month outcome vs normal at u, NaN unless the window is complete and m(u) finite. */
function vsNormalPp(r: Vec, m: Vec, u: number): number {
  if (u + H12 >= r.length || !fin(m[u])) return NaN;
  let s = 0;
  for (let k = 1; k <= H12; k++) {
    const v = r[u + k];
    if (!fin(v)) return NaN;
    s += v;
  }
  return 100 * (s - H12 * m[u]);
}

/**
 * Per-spell aggregates for record.targets[].spells: meanYSign = sign of the
 * mean y^1 over the spell's months [from, to] with finite y^1 (ties +1);
 * meanVsNormalPp = mean over its months u with a complete 12-month window of
 * 100·(Σ_{k=1..12} r(u + k) − 12·m(u)), unsigned (0 when no month has a
 * window). Output rounds to 0.5 pp.
 * (I5: full precision here; output.ts rounds. No finite y^1 → +1.)
 */
export function spellAggregates(spell: EpisodeSpell, y1: Vec, r: Vec, m: Vec): { meanYSign: 1 | -1; meanVsNormalPp: number } {
  let sy = 0;
  let ny = 0;
  let sv = 0;
  let nv = 0;
  for (let u = spell.from; u <= spell.to; u++) {
    if (fin(y1[u])) {
      sy += y1[u];
      ny++;
    }
    const v = vsNormalPp(r, m, u);
    if (fin(v)) {
      sv += v;
      nv++;
    }
  }
  return { meanYSign: ny > 0 && sy / ny < 0 ? -1 : 1, meanVsNormalPp: nv > 0 ? sv / nv : 0 };
}

/**
 * The walk-forward call record (card record and record.targets[].callRecord):
 * call spells = maximal runs of called months in range of one direction
 * (sign of s), runs of the same direction separated by ≤ mergeGap months
 * merged; per spell, vs = mean over its months u with a complete window of
 * 100·(Σ_{k=1..12} r(u + k) − 12·m(u)); hit = sign(vs) = the spell's
 * direction. spells = count, hit = hit share (0 when none), meanVsNormalPp =
 * dirNow·mean(dir_spell·vs) (0 when none), dirNow = sign(s at the range end,
 * +1 when 0): the mean outcome vs normal expressed in the current call's
 * direction, as the fixtures show ("−2.5" on an underweight DUR card that was
 * right). Descriptive (the final grade decides which months are calls).
 * (I5: mergeGap = evaluation.episodes.mergeGap; only spells with at least one
 * complete window are counted, and "its months" are its called months.)
 */
export function callRecord(called: Flags, s: Vec, r: Vec, m: Vec, range: Range): { spells: number; hit: number; meanVsNormalPp: number } {
  const [from, to] = range;
  type Run = { dir: 1 | -1; last: number; months: number[] };
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (let u = from; u <= to; u++) {
    if (!called[u]) continue;
    const dir: 1 | -1 = s[u] < 0 ? -1 : 1;
    if (cur && cur.dir === dir && u - cur.last - 1 <= EPISODES.mergeGap) {
      cur.months.push(u);
      cur.last = u;
    } else {
      cur = { dir, last: u, months: [u] };
      runs.push(cur);
    }
  }
  let spells = 0;
  let hits = 0;
  let sum = 0;
  for (const run of runs) {
    let sv = 0;
    let nv = 0;
    for (const u of run.months) {
      const v = vsNormalPp(r, m, u);
      if (fin(v)) {
        sv += v;
        nv++;
      }
    }
    if (!nv) continue;
    const vs = sv / nv;
    spells++;
    if (signOf(vs) === run.dir) hits++;
    sum += run.dir * vs;
  }
  if (!spells) return { spells: 0, hit: 0, meanVsNormalPp: 0 };
  const dirNow = to >= 0 && to < s.length && s[to] < 0 ? -1 : 1;
  return { spells, hit: hits / spells, meanVsNormalPp: (dirNow * sum) / spells };
}

/** The coordinate a target's type refers to (null for TR); re-exported convenience over config.coordForType for the target id. */
export function typeCoord(a: TargetId, type: CoordType): CoordId | null {
  return coordForType(targetConfig(a), type);
}
