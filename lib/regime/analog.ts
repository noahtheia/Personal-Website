// Analog weights, novelty, the regime-context tilt and its decompositions
// (owner I4; spec 3.5, 3.7, 4.4, 4.6; config "analog",
// "forecast.regimeContext", "forecast.drivers").
//
// STATE ONLY: the weights depend on the state alone and are fitted to no
// return. They are built once per panel (base and revised) and stay fixed
// under every placebo draw. The tilt A = λ[Σ w e / Σ w − mean e] is the only
// outcome-dependent piece here and is the hot loop of the main placebo
// (contextTilts: one pass over each weight row for all 10 targets).
//
// Distance (config analog._doc): d²(t, i) = Σ_blocks (1/6)(1/|B|) Σ_{j∈B}
// (z_j(t) − z_j(i))², over the 14 coordinates; a restricted block set S
// (Shapley) uses only the blocks in S with the same per-block weights.
// Pool P_t = {i : p0 ≤ i ≤ t − embargo, full state at i}; |P_t| ≥ poolMin.
// With poolMin 120 and embargo 36 on a panel full from 1964-01, the first row
// is at analog.firstPoolMonth (1976-12) and every analog-based window starts
// the month after (analog.firstWindowMonth, 1977-01; spec 3.5).
// w_i = exp(−(d² − min d²)/(2β²)), β by bisection on log β over
// bandwidth.range, at most maxSteps, until Kish N = (Σw)²/Σw² is within the
// relative tolerance of kish.fraction·|P_t| (if never within tolerance, the
// last midpoint).
//
// Numerical guard (not a model parameter): the exponent is floored at
// EXP_FLOOR (−700), so a full-state pool month never underflows to weight 0.
// Hence w_i > 0 exactly for the pool months (full state) and w_i = 0 exactly
// for the months without a full state, and every consumer (contextTilts,
// macro.analogProbability, spells) identifies the pool by w > 0. A floored
// weight is below 1e−304 and changes no sum.

import { CONFIG } from "./config.ts";
import type { AnalogResult, AnalogSpell, AnalogWeights, Calendar, Flags, Memberships, NoveltyResult, Range, ReturnsBook, StatePanel, Vec } from "./engine-types.ts";
import { TARGET_INDEX, nanVec } from "./engine-types.ts";
import { BLOCK_IDS, COORD_IDS, NAME_IDS, PRIMITIVE_TARGET_IDS } from "./ids.ts";
import { monthDiff } from "./months.ts";
import type { BlockId, CoordId, Month, NameId, TargetId } from "./types.ts";

/** The state as a row-major n × 14 matrix in COORD_IDS order (NaN rows where the state is incomplete) plus the full flags; built once per panel. */
export type StateMatrix = { n: number; dims: number; data: Float64Array; full: Flags };

const DIMS = COORD_IDS.length;

/** Lower bound of the weight exponent (see the header): exp(−700) ≈ 1e−304 > 0. */
export const EXP_FLOOR = -700;

/** Pack a panel's coordinate z into a StateMatrix (COORD_IDS column order). */
export function stateMatrix(panel: StatePanel): StateMatrix {
  const n = panel.cal.n;
  const data = new Float64Array(n * DIMS).fill(NaN);
  const full = new Uint8Array(n);
  const cols = COORD_IDS.map((id) => panel.z[id]);
  for (let t = 0; t < n; t++) {
    let ok = true;
    for (let j = 0; j < DIMS; j++) {
      const v = cols[j][t];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    full[t] = 1;
    for (let j = 0; j < DIMS; j++) data[t * DIMS + j] = cols[j][t];
  }
  return { n, dims: DIMS, data, full };
}

/** Per-coordinate distance weights in COORD_IDS order: (1/6)(1/|B|) for coordinates in the blocks of S (default all six), 0 otherwise. */
export function distanceWeights(blocks?: readonly BlockId[]): Float64Array {
  const list = CONFIG.blocks.list;
  const use = new Set<BlockId>(blocks ?? list.map((b) => b.id));
  for (const b of use) if (!list.some((x) => x.id === b)) throw new Error(`analog: unknown block ${b}`);
  const w = new Float64Array(DIMS);
  for (const b of list) {
    if (!use.has(b.id)) continue;
    for (const c of b.coords) w[coordColumn(c)] = 1 / list.length / b.coords.length;
  }
  return w;
}

/** d² between a state vector (length 14, COORD_IDS order) and row i of the matrix under the coordinate weights. */
export function distance2(x: ArrayLike<number>, m: StateMatrix, i: number, coordW: Float64Array): number {
  const o = i * m.dims;
  const d = m.data;
  let s = 0;
  for (let j = 0; j < m.dims; j++) {
    const cw = coordW[j];
    if (cw === 0) continue;
    const u = x[j] - d[o + j];
    s += cw * u * u;
  }
  return s;
}

/** Writes w_j = exp(max(EXP_FLOOR, −(d2_j − min)/(2β²))) (0 where d2_j is NaN) and returns Σw, Σw². */
function fillWeights(d2: Float64Array, len: number, min: number, beta: number, w: Float64Array, acc: Float64Array): void {
  const inv = 1 / (2 * beta * beta);
  let s = 0;
  let s2 = 0;
  for (let j = 0; j < len; j++) {
    const v = d2[j];
    if (v !== v) {
      w[j] = 0;
      continue;
    }
    let a = -(v - min) * inv;
    if (a < EXP_FLOOR) a = EXP_FLOOR;
    const x = Math.exp(a);
    w[j] = x;
    s += x;
    s2 += x * x;
  }
  acc[0] = s;
  acc[1] = s2;
}

const ACC = new Float64Array(2);

/**
 * Solve the bandwidth for one decision month: given d² of the pool months
 * (pool order), find β with Kish N = kish.fraction·count within tolerance and
 * write the weights (max 1) into w. Returns β, Kish N, Σw. Entries of d2 that
 * are NaN are not pool months (no full state): their weight is 0. count is the
 * pool size |P_t| (the number of finite d2 entries). Monotone: Kish N rises
 * with β, so the bisection moves up when Kish N is below target.
 */
export function solveBandwidth(d2: Float64Array, count: number, w: Float64Array): { beta: number; kish: number; sumW: number } {
  const len = d2.length;
  let min = Infinity;
  let finite = 0;
  for (let j = 0; j < len; j++) {
    const v = d2[j];
    if (v === v) {
      finite++;
      if (v < min) min = v;
    }
  }
  if (!finite || !(count > 0)) {
    w.fill(0, 0, len);
    return { beta: NaN, kish: NaN, sumW: NaN };
  }
  const { fraction, tolerance } = CONFIG.analog.kish;
  const { range, maxSteps } = CONFIG.analog.bandwidth;
  const target = fraction * count;
  let lo = Math.log(range[0]);
  let hi = Math.log(range[1]);
  let beta = NaN;
  let kish = NaN;
  let sumW = NaN;
  for (let step = 0; step < maxSteps; step++) {
    const mid = (lo + hi) / 2;
    beta = Math.exp(mid);
    fillWeights(d2, len, min, beta, w, ACC);
    sumW = ACC[0];
    kish = (ACC[0] * ACC[0]) / ACC[1];
    if (Math.abs(kish - target) <= tolerance * target) break;
    if (kish < target) lo = mid;
    else hi = mid;
  }
  return { beta, kish, sumW };
}

let D2_SCRATCH = new Float64Array(0);

function d2Scratch(len: number): Float64Array {
  if (D2_SCRATCH.length < len) D2_SCRATCH = new Float64Array(Math.max(len, 2 * D2_SCRATCH.length));
  return D2_SCRATCH.subarray(0, len);
}

/** First full-state row of a matrix, or −1. */
function firstFullRow(m: StateMatrix): number {
  for (let t = 0; t < m.n; t++) if (m.full[t]) return t;
  return -1;
}

/** The shared row solver of buildAnalogWeights and analogRowAt (bit-identical results for the same x). */
function solveRow(x: ArrayLike<number>, m: StateMatrix, p0: number, last: number, coordW: Float64Array, out: Float64Array): { beta: number; kish: number; sumW: number; count: number } {
  const len = last - p0 + 1;
  const d2 = d2Scratch(len);
  let count = 0;
  for (let j = 0; j < len; j++) {
    const i = p0 + j;
    if (!m.full[i]) {
      d2[j] = NaN;
      continue;
    }
    d2[j] = distance2(x, m, i, coordW);
    count++;
  }
  const r = solveBandwidth(d2, count, out);
  return { ...r, count };
}

function lambdaOf(kish: number): number {
  return kish / (kish + CONFIG.forecast.regimeContext.kappa);
}

/**
 * Weights for every decision month (spec 3.5). p0 = the first full-state
 * month index (panel.firstFull); rows[t] covers i = p0 .. t − embargo (0 for
 * months without a full state); null where t lacks a full state or |P_t| <
 * poolMin. lambda = Kish/(Kish + forecast.regimeContext.kappa).
 * opts.blocks restricts the distance (Shapley; default all six). The first
 * row is at config analog.firstPoolMonth (1976-12) for a panel full from
 * 1964-01 (120 pool months 1964-01..1973-12), and the analog-based windows
 * start the month after (analog.firstWindowMonth, 1977-01; unit test).
 * Rows are ragged: rows[t].length = t − embargo − p0 + 1.
 */
export function buildAnalogWeights(panel: StatePanel, opts: { blocks?: readonly BlockId[]; matrix?: StateMatrix } = {}): AnalogWeights {
  const m = opts.matrix ?? stateMatrix(panel);
  if (m.n !== panel.cal.n) throw new Error("analog: matrix and panel calendars differ");
  const n = m.n;
  const { embargo, poolMin } = CONFIG.analog;
  const coordW = distanceWeights(opts.blocks);
  const rows: (Float64Array | null)[] = new Array<Float64Array | null>(n).fill(null);
  const sumW = nanVec(n);
  const kish = nanVec(n);
  const lambda = nanVec(n);
  const beta = nanVec(n);
  const poolSize = nanVec(n);
  const p0 = firstFullRow(m);
  const out: AnalogWeights = { p0: p0 < 0 ? 0 : p0, embargo, rows, sumW, kish, lambda, beta, poolSize };
  if (p0 < 0) return out;
  const cum = new Int32Array(n + 1);
  for (let t = 0; t < n; t++) cum[t + 1] = cum[t] + m.full[t];
  for (let t = 0; t < n; t++) {
    if (!m.full[t]) continue;
    const last = t - embargo;
    if (last < p0) continue;
    const count = cum[last + 1] - cum[p0];
    if (count < poolMin) continue;
    const x = m.data.subarray(t * DIMS, (t + 1) * DIMS);
    const row = new Float64Array(last - p0 + 1);
    const r = solveRow(x, m, p0, last, coordW, row);
    rows[t] = row;
    sumW[t] = r.sumW;
    kish[t] = r.kish;
    lambda[t] = lambdaOf(r.kish);
    beta[t] = r.beta;
    poolSize[t] = r.count;
  }
  return out;
}

/**
 * The weight row at decision month t for an arbitrary state vector x (length
 * 14, COORD_IDS order) instead of the panel's own state at t: used by the
 * regime-context trigger scan (one coordinate moved by δ) and by Shapley
 * (blocks restricted). Same pool, embargo and bandwidth rule as
 * buildAnalogWeights; null when the pool is too small or x is not finite in a
 * coordinate the distance uses. With x = stateVectorAt(m, t) and all blocks
 * the row equals buildAnalogWeights(…).rows[t] bit for bit.
 */
export function analogRowAt(x: ArrayLike<number>, m: StateMatrix, t: number, blocks?: readonly BlockId[]): { w: Float64Array; p0: number; sumW: number; kish: number; lambda: number } | null {
  const coordW = distanceWeights(blocks);
  for (let j = 0; j < DIMS; j++) if (coordW[j] > 0 && !Number.isFinite(x[j])) return null;
  const p0 = firstFullRow(m);
  if (p0 < 0) return null;
  const last = Math.min(t - CONFIG.analog.embargo, m.n - 1);
  if (last < p0) return null;
  let count = 0;
  for (let i = p0; i <= last; i++) count += m.full[i];
  if (count < CONFIG.analog.poolMin) return null;
  const w = new Float64Array(last - p0 + 1);
  const r = solveRow(x, m, p0, last, coordW, w);
  return { w, p0, sumW: r.sumW, kish: r.kish, lambda: lambdaOf(r.kish) };
}

/**
 * Novelty (spec 3.5): stat(t) = mean of the k smallest distances d(t, i) =
 * √d²(t, i) over full-state months i ≤ t − lag (state only, no embargo; NaN
 * with fewer than k such months); pct(t) = 100·#{u < t with finite stat, u ≥
 * walkForwardFrom : stat(u) < stat(t)} / #{…}, NaN until minHistory earlier
 * values; unusual = pct ≥ unusualPct.
 */
export function novelty(panel: StatePanel, m?: StateMatrix): NoveltyResult {
  const mm = m ?? stateMatrix(panel);
  const n = mm.n;
  const { k, lag, minHistory, unusualPct } = CONFIG.analog.novelty;
  const coordW = distanceWeights();
  const stat = nanVec(n);
  const pct = nanVec(n);
  const unusual = new Uint8Array(n);
  const fullIdx: number[] = [];
  for (let t = 0; t < n; t++) if (mm.full[t]) fullIdx.push(t);
  const best = new Float64Array(k);
  for (const t of fullIdx) {
    const x = mm.data.subarray(t * DIMS, (t + 1) * DIMS);
    let cnt = 0;
    for (const i of fullIdx) {
      if (i > t - lag) break;
      const d = Math.sqrt(distance2(x, mm, i, coordW));
      if (cnt < k) {
        let p = cnt++;
        while (p > 0 && best[p - 1] > d) {
          best[p] = best[p - 1];
          p--;
        }
        best[p] = d;
      } else if (d < best[k - 1]) {
        let p = k - 1;
        while (p > 0 && best[p - 1] > d) {
          best[p] = best[p - 1];
          p--;
        }
        best[p] = d;
      }
    }
    if (cnt < k) continue;
    let s = 0;
    for (let q = 0; q < k; q++) s += best[q];
    stat[t] = s / k;
  }
  const wf = Math.max(0, monthDiff(panel.cal.start, CONFIG.evaluation.windows.walkForwardFrom));
  for (let t = 0; t < n; t++) {
    const st = stat[t];
    if (!Number.isFinite(st)) continue;
    let tot = 0;
    let below = 0;
    for (let u = wf; u < t; u++) {
      const su = stat[u];
      if (!Number.isFinite(su)) continue;
      tot++;
      if (su < st) below++;
    }
    if (tot < minHistory) continue;
    pct[t] = (100 * below) / tot;
    if (pct[t] >= unusualPct) unusual[t] = 1;
  }
  return { stat, pct, unusual };
}

/** The tilt of one outcome series with one weight row: λ·[Σ w e / Σ w − mean e] over pool months (w > 0) with e finite; NaN if none. */
function tiltOne(row: Float64Array, p0: number, lam: number, ek: Vec): number {
  let sw = 0;
  let swe = 0;
  let se = 0;
  let c = 0;
  const len = row.length;
  for (let j = 0; j < len; j++) {
    const w = row[j];
    if (w > 0) {
      const v = ek[p0 + j];
      if (v === v) {
        sw += w;
        swe += w * v;
        se += v;
        c++;
      }
    }
  }
  return c > 0 ? lam * (swe / sw - se / c) : NaN;
}

/**
 * The regime-context tilt for several outcome series at once (spec 4.4): for
 * each series k and each t in [from, to] with a weight row,
 * out[k][t] = λ_t·[Σ_{i∈P_t, e_k(i) finite} w_i e_k(i) / Σ w_i − mean_{same i} e_k(i)]
 * (the pool restricted to months where e_k exists; NaN if none). λ_t is the
 * full-pool λ (weights.lambda). out vectors are overwritten in [from, to] only
 * (NaN at months without a weight row). This is the hot loop: each weight row
 * is visited once per t and stays in cache while the series are summed over
 * it; no allocation.
 */
export function contextTilts(weights: AnalogWeights, e: readonly Vec[], out: readonly Vec[], range: Range): void {
  const K = e.length;
  const from = Math.max(0, range[0]);
  const to = Math.min(weights.rows.length - 1, range[1]);
  const p0 = weights.p0;
  for (let t = from; t <= to; t++) {
    const row = weights.rows[t];
    if (!row) {
      for (let k = 0; k < K; k++) out[k][t] = NaN;
      continue;
    }
    const lam = weights.lambda[t];
    for (let k = 0; k < K; k++) out[k][t] = tiltOne(row, p0, lam, e[k]);
  }
}

/**
 * The π decomposition at t (spec 3.7): π_name = Σ w_i m_name(i) / Σ w_i and
 * A_name = the tilt with weights w_i·m_name(i) (same λ, same pool mean), so
 * Σ π_name A_name = A(t) exactly (memberships sum to 1 in every pool month;
 * they are defined at every full-state month). The pool is the one of A(t):
 * pool months with e finite. A_name = 0 when π_name = 0. Returns NAME_IDS
 * order; [] when t has no weight row or no pool month has e. Used for the
 * card's regime split (in pp by the caller: ×100·σ·√12).
 */
export function piDecomposition(weights: AnalogWeights, memberships: Memberships, e: Vec, t: number): { name: NameId; pi: number; A: number }[] {
  const row = weights.rows[t];
  if (!row) return [];
  const p0 = weights.p0;
  const names = memberships.names;
  const Q = NAME_IDS.length;
  const swm = new Float64Array(Q);
  const swme = new Float64Array(Q);
  let sw = 0;
  let se = 0;
  let c = 0;
  for (let j = 0; j < row.length; j++) {
    const w = row[j];
    if (!(w > 0)) continue;
    const i = p0 + j;
    const v = e[i];
    if (v !== v) continue;
    sw += w;
    se += v;
    c++;
    for (let q = 0; q < Q; q++) {
      const wm = w * names[q][i];
      swm[q] += wm;
      swme[q] += wm * v;
    }
  }
  if (!c) return [];
  const lam = weights.lambda[t];
  const mean = se / c;
  return NAME_IDS.map((name, q) => ({ name, pi: swm[q] / sw, A: swm[q] > 0 ? lam * (swme[q] / swm[q] - mean) : 0 }));
}

/** Shapley weight |S|!(n − |S| − 1)!/n! for a coalition of size s among n players. */
function shapleyWeight(s: number, n: number): number {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  let a = 1;
  for (let i = 2; i <= s; i++) a *= i;
  let b = 1;
  for (let i = 2; i <= n - s - 1; i++) b *= i;
  return (a * b) / f;
}

/**
 * Exact block-Shapley split of A(t) for several outcome series at once (spec
 * 4.6): v_k(S) = the tilt of series k at t with weights from analogRowAt
 * restricted to the blocks of S (bandwidth re-solved to the Kish fraction),
 * v(∅) = 0, v(all) = A_k(t) as computed by contextTilts (the weight row of
 * `weights`). Every v(S) uses the full pool's λ_t (weights.lambda[t]): the
 * re-solved rows have the same Kish target, so λ differs only within the
 * Kish tolerance, and one λ keeps the split a split of the weighting pattern.
 * The 62 restricted weight rows (proper non-empty subsets) are solved ONCE and
 * shared by every series (one call for all primitive targets at D, not one per
 * target; EQ_DUR is σ-weighted EQ minus DUR in pp by the caller, since the
 * tilt is linear in e with one weight vector). out[k] has six values
 * (BLOCK_IDS order) summing to A_k(t) within 1e-12; all NaN when t has no
 * weight row or A_k(t) is NaN. Computed at D only, for the targets with a
 * tilt.
 */
export function shapleyBlocks(m: StateMatrix, weights: AnalogWeights, e: readonly Vec[], t: number): Record<BlockId, number>[] {
  const K = e.length;
  const nb = BLOCK_IDS.length;
  const nS = 1 << nb;
  const record = (vals: ArrayLike<number>): Record<BlockId, number> => Object.fromEntries(BLOCK_IDS.map((b, q) => [b, vals[q]])) as Record<BlockId, number>;
  const row = weights.rows[t];
  if (!row) return e.map(() => record(new Float64Array(nb).fill(NaN)));
  const lam = weights.lambda[t];
  const x = stateVectorAt(m, t);
  const v = new Float64Array(nS * K);
  for (let k = 0; k < K; k++) v[(nS - 1) * K + k] = tiltOne(row, weights.p0, lam, e[k]);
  for (let S = 1; S < nS - 1; S++) {
    const blocks = BLOCK_IDS.filter((_, q) => S & (1 << q));
    const r = analogRowAt(x, m, t, blocks);
    for (let k = 0; k < K; k++) v[S * K + k] = r ? tiltOne(r.w, r.p0, lam, e[k]) : NaN;
  }
  const wts = Array.from({ length: nb }, (_, s) => shapleyWeight(s, nb));
  const popcount = (S: number): number => {
    let c = 0;
    for (let q = 0; q < nb; q++) if (S & (1 << q)) c++;
    return c;
  };
  return e.map((_, k) => {
    const phi = new Float64Array(nb);
    if (!Number.isFinite(v[(nS - 1) * K + k])) return record(phi.fill(NaN));
    for (let q = 0; q < nb; q++) {
      const bit = 1 << q;
      let s = 0;
      for (let S = 0; S < nS; S++) {
        if (S & bit) continue;
        s += wts[popcount(S)] * (v[(S | bit) * K + k] - v[S * K + k]);
      }
      phi[q] = s;
    }
    return record(phi);
  });
}

/** 100·Σ_{h=1..H} r(t + h) with H = forecast.displayHorizon (12): identical to returns.realised12Pp, kept local so this module reads no outcome module. NaN unless complete. */
function realisedPp(r: Vec, t: number): number {
  const H = CONFIG.forecast.displayHorizon;
  if (t + H >= r.length) return NaN;
  let s = 0;
  for (let h = 1; h <= H; h++) {
    const v = r[t + h];
    if (!Number.isFinite(v)) return NaN;
    s += v;
  }
  return 100 * s;
}

/**
 * Nearest analog spells at t (spec 3.5; config analog.spells):
 * 1. the "analog months" are the pool months with the largest weights,
 *    sorted descending (ties: earlier month first), up to and including the
 *    month at which their cumulative weight first reaches countCover (80%) of
 *    Σw;
 * 2. analog months are merged into spells when separated by ≤ mergeGap
 *    calendar months without an analog month (the episode rule of
 *    score.episodeSpells); a spell's share = its analog months' weight / Σw;
 * 3. spells are ranked by share (ties: earlier start first); spells80 = the
 *    number of spells; the listed spells are the top-ranked ones until their
 *    cumulative share reaches listCover (50%);
 * 4. regime = argmax over names of Σ w_i m_name(i) over the spell's analog
 *    months (published real-time memberships; ties: NAME_IDS order);
 * 5. outcomes = per primitive target with data, the mean over the spell's
 *    analog months i of the realised 12-month return 100·Σ r_a(i+1..i+12)
 *    (returns.r, the outcome copy; i + 12 ≤ t − 24 holds by the embargo);
 *    targets with no complete window in the spell are omitted.
 *    returns null → every spell's outcomes = [] (BLINDNESS: per-spell realised
 *    returns conditioned on state similarity link the state to target
 *    returns, so --state-only, which runs on REAL returns, passes null; blind
 *    and real-after-unblinding runs pass their ReturnsBook).
 * cal labels the spell months (start, end); it is the run's calendar (with
 * returns = null nothing else carries it).
 * Full precision; output rounds shares (2 dp) and outcomes (0.5 pp).
 */
export function nearestSpells(weights: AnalogWeights, t: number, memberships: { names: readonly Vec[] }, returns: ReturnsBook | null, cal: { months: readonly Month[] }): { spells80: number; spells: AnalogSpell[] } {
  const row = weights.rows[t];
  const sumW = weights.sumW[t];
  if (!row || !(sumW > 0)) return { spells80: 0, spells: [] };
  const { mergeGap, listCover, countCover } = CONFIG.analog.spells;
  const p0 = weights.p0;
  const idx: number[] = [];
  for (let j = 0; j < row.length; j++) if (row[j] > 0) idx.push(j);
  idx.sort((a, b) => row[b] - row[a] || a - b);
  const chosen: number[] = [];
  let cum = 0;
  for (const j of idx) {
    chosen.push(j);
    cum += row[j];
    if (cum >= countCover * sumW) break;
  }
  chosen.sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const j of chosen) {
    const g = groups[groups.length - 1];
    if (g && j - g[g.length - 1] - 1 <= mergeGap) g.push(j);
    else groups.push([j]);
  }
  const ranked = groups
    .map((g) => {
      let w = 0;
      for (const j of g) w += row[j];
      return { g, share: w / sumW };
    })
    .sort((a, b) => b.share - a.share || a.g[0] - b.g[0]);
  const listed: AnalogSpell[] = [];
  let covered = 0;
  for (const { g, share } of ranked) {
    if (covered >= listCover) break;
    covered += share;
    const acc = new Float64Array(NAME_IDS.length);
    for (const j of g) {
      const i = p0 + j;
      for (let q = 0; q < NAME_IDS.length; q++) {
        const mv = memberships.names[q][i];
        if (Number.isFinite(mv)) acc[q] += row[j] * mv;
      }
    }
    let best = 0;
    for (let q = 1; q < NAME_IDS.length; q++) if (acc[q] > acc[best]) best = q;
    const outcomes: { target: TargetId; pp12: number }[] = [];
    if (returns) {
      for (const a of PRIMITIVE_TARGET_IDS) {
        const r = returns.r[TARGET_INDEX[a]];
        let s = 0;
        let c = 0;
        for (const j of g) {
          const v = realisedPp(r, p0 + j);
          if (Number.isFinite(v)) {
            s += v;
            c++;
          }
        }
        if (c) outcomes.push({ target: a, pp12: s / c });
      }
    }
    listed.push({ start: cal.months[p0 + g[0]], end: cal.months[p0 + g[g.length - 1]], share, regime: NAME_IDS[best], outcomes });
  }
  return { spells80: ranked.length, spells: listed };
}

/**
 * Forward regime mix at t (descriptive, "not tested"): Σ w_i m_name(i + horizon) / Σ w_i in NAME_IDS order
 * over the pool months whose membership at i + horizon is defined (i + horizon ≤ t − 24 by the embargo), so
 * the mix sums to 1; [] when t has no weights or no such month.
 */
export function forwardMix(weights: AnalogWeights, memberships: { names: readonly Vec[] }, t: number): number[] {
  const row = weights.rows[t];
  if (!row) return [];
  const h = CONFIG.analog.forwardMix.horizon;
  const Q = NAME_IDS.length;
  const acc = new Float64Array(Q);
  let sw = 0;
  for (let j = 0; j < row.length; j++) {
    const w = row[j];
    if (!(w > 0)) continue;
    const i = weights.p0 + j + h;
    if (i > t) continue;
    let ok = true;
    for (let q = 0; q < Q; q++) if (!Number.isFinite(memberships.names[q][i])) ok = false;
    if (!ok) continue;
    sw += w;
    for (let q = 0; q < Q; q++) acc[q] += w * memberships.names[q][i];
  }
  if (!(sw > 0)) return [];
  return Array.from(acc, (a) => a / sw);
}

/**
 * Everything analog contributes for panel `panel` at D (cal.n − 1): weights,
 * novelty, Kish N, spells, forward mix. returns null (--state-only on real
 * data) → spells without outcomes (nearestSpells); nothing else reads returns.
 */
export function runAnalog(panel: StatePanel, published: { names: readonly Vec[] }, returns: ReturnsBook | null, cal: Calendar): AnalogResult & { matrix: StateMatrix } {
  if (panel.cal.n !== cal.n) throw new Error("analog: panel and run calendars differ");
  const matrix = stateMatrix(panel);
  const weights = buildAnalogWeights(panel, { matrix });
  const nov = novelty(panel, matrix);
  const D = cal.n - 1;
  const sp = nearestSpells(weights, D, published, returns, cal);
  return { weights, novelty: nov, kish: weights.kish[D], spells80: sp.spells80, spells: sp.spells, forward12: forwardMix(weights, published, D), matrix };
}

/** Coordinates in COORD_IDS order (the StateMatrix column order); convenience re-export for callers building x vectors. A copy: callers may move a coordinate. */
export function stateVectorAt(m: StateMatrix, t: number): Float64Array {
  return Float64Array.from(m.data.subarray(t * m.dims, (t + 1) * m.dims));
}

/** Column index of a coordinate in a StateMatrix. */
export function coordColumn(id: CoordId): number {
  const j = (COORD_IDS as readonly string[]).indexOf(id);
  if (j < 0) throw new Error(`analog: unknown coordinate ${id}`);
  return j;
}
