// Named regimes and chips (owner I3; spec 3.1–3.4, 3.8; config "regimes",
// "chips"). Measurement-model errors and their expanding covariance, Halton
// cell probabilities, calibrated memberships (real-time and hindsight),
// headline (modal, mixed, since, alert), inflation direction, chips with
// native strings, calibration slopes and reliability tables, numeric vs words,
// the frame-sensitivity line and flip distances.
//
// STATE ONLY (macro data; no returns). Names describe the state and never
// enter a forecast except through the analog layer's π decomposition.
//
// Axis order is REGIME_AXES [g_lvl, g_mom, i_lvl, i_mom]; a sign cell index is
// Σ_j bit_j·2^j with bit_j = 1 when axis j ≥ its threshold (0, or config
// hotAt for the inflation axis: "≥ 0 is +"). Names: phase from (g_lvl sign,
// g_mom sign) per config regimes.phases, times inflation hot (i_lvl ≥ hotAt)
// or cool; i_mom only sets the direction modifier.

import { CONFIG, type ChipConfig, coordinate, regimeName } from "./config.ts";
import { MINUS, fmtNum, fmtSigned, monthAbbr } from "./engine-types.ts";
import type { AnalogResult, AxisCalibration, Chip, Flip, Flags, MeasurementModel, Memberships, PricingResult, RegimeAxis, RegimeResult, SeriesBook, StatePanel, Vec } from "./engine-types.ts";
import { NAME_IDS, REGIME_AXES } from "./ids.ts";
import { cholesky, haltonPoints, logit, logitFit, normInv } from "./linalg.ts";
import { addMonths, monthDiff } from "./months.ts";
import { levelObsMonth, pricedPath } from "./pricing.ts";
import { mainObsMonth } from "./realtime.ts";
import type { RegimeLog } from "./schema.ts";
import { nativeReading, zMoveToNative } from "./state.ts";
import type { BlockId, CoordId, Month, NameId, PricingId } from "./types.ts";

// ---------------------------------------------------------------- fixed structure (from the config, checked once)

const MEAS = CONFIG.regimes.measurement;
const N_AXES = REGIME_AXES.length;
const N_CELLS = 1 << N_AXES;
const N_NAMES = NAME_IDS.length;

if (MEAS.axes.length !== N_AXES || MEAS.axes.some((a, j) => a !== REGIME_AXES[j])) {
  throw new Error(`config regimes.measurement.axes (${MEAS.axes.join(", ")}) must equal REGIME_AXES (${REGIME_AXES.join(", ")})`);
}
if (MEAS.halton.bases.length !== N_AXES) throw new Error(`config regimes.measurement.halton.bases needs ${N_AXES} bases`);

function axisIndex(coord: CoordId): number {
  const j = (REGIME_AXES as readonly CoordId[]).indexOf(coord);
  if (j < 0) throw new Error(`${coord} is not a regime axis`);
  return j;
}

const LEVEL_AXIS = axisIndex(CONFIG.regimes.phaseAxes.level);
const MOMENTUM_AXIS = axisIndex(CONFIG.regimes.phaseAxes.momentum);
const INFLATION_AXIS = axisIndex(CONFIG.regimes.inflationAxis);
const DIRECTION_AXIS = axisIndex(CONFIG.regimes.direction.axis);

/** The value at or above which axis j counts as "+" (config: "≥ 0 is +"; hotAt for the inflation axis). */
const AXIS_THRESHOLD: readonly number[] = REGIME_AXES.map((_, j) => (j === INFLATION_AXIS ? CONFIG.regimes.hotAt : 0));

/** Name index (NAME_IDS order) of each of the 16 sign cells. */
const CELL_NAME: Int8Array = (() => {
  const out = new Int8Array(N_CELLS).fill(-1);
  for (let c = 0; c < N_CELLS; c++) {
    const lvl = (c >> LEVEL_AXIS) & 1 ? 1 : -1;
    const mom = (c >> MOMENTUM_AXIS) & 1 ? 1 : -1;
    const hot = (c >> INFLATION_AXIS) & 1 ? "hot" : "cool";
    const phase = CONFIG.regimes.phases.find((p) => p.level === lvl && p.momentum === mom);
    if (!phase) throw new Error(`config regimes.phases has no phase for level ${lvl}, momentum ${mom}`);
    const name = CONFIG.regimes.names.find((n) => n.phase === phase.id && n.inflation === hot);
    if (!name) throw new Error(`config regimes.names has no name for ${phase.id} × ${hot}`);
    out[c] = (NAME_IDS as readonly string[]).indexOf(name.id);
  }
  return out;
})();

/** Label of a name (config). */
function nameLabel(id: NameId): string {
  return regimeName(id).label;
}

function capitalise(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** True when all of the 8 name probabilities at t are finite. */
function definedAt(names: readonly Vec[], t: number): boolean {
  for (let k = 0; k < names.length; k++) if (!Number.isFinite(names[k][t])) return false;
  return true;
}

/** Argmax name index at t (ties: first in NAME_IDS order); −1 when undefined. */
export function modalIndexAt(names: readonly Vec[], t: number): number {
  if (!definedAt(names, t)) return -1;
  let best = 0;
  for (let k = 1; k < names.length; k++) if (names[k][t] > names[best][t]) best = k;
  return best;
}

function modalOfNames(ps: ArrayLike<number>): number {
  let best = 0;
  for (let k = 1; k < ps.length; k++) if (ps[k] > ps[best]) best = k;
  return best;
}

// ---------------------------------------------------------------- measurement model (spec 3.1)

/**
 * Spec 3.1. errors[a][s] = revised.x[a][s + h] − x_rt[a][s] (h = measurement
 * horizon 3), defined only when revised.settled[s + h] (s + settledLag ≤ D)
 * and both are finite. Σ_t = the centred sample covariance (n − 1) of the
 * error vectors of months s with s + settledLag ≤ t and all four errors
 * finite, once there are ≥ minMonths of them; months before the first such
 * estimate (or before firstEstimate, 1977-01) use the first estimate (flagged,
 * descriptive only). chol[t] = cholesky(Σ_t) (linalg); a non-positive-definite
 * Σ_t is an error worth failing on (it throws, naming the month). Inputs: the
 * realtime panel's axes and state.revisedAxes(book, panel, revisionVintageLag).
 *
 * firstEstimate = max(index of config firstEstimate, first t with ≥ minMonths
 * settled errors); −1 (and every Σ null) when the calendar has no such month.
 * The covariance is accumulated with Welford's update in calendar order, so it
 * is deterministic and one-sided (Σ_t reads errors of s ≤ t − settledLag only).
 */
export function measurementModel(panel: StatePanel, revised: { x: Record<RegimeAxis, Vec>; settled: Uint8Array }): MeasurementModel {
  const cal = panel.cal;
  const n = cal.n;
  const h = MEAS.horizon;
  const lag = MEAS.settledLag;
  const errors: Vec[] = REGIME_AXES.map(() => new Float64Array(n).fill(NaN));
  for (let j = 0; j < N_AXES; j++) {
    const a = REGIME_AXES[j];
    const xrt = panel.z[a];
    const xrev = revised.x[a];
    if (!xrt || !xrev) throw new Error(`measurementModel: axis ${a} missing from the panel or the revised axes`);
    for (let s = 0; s + h < n; s++) {
      if (!revised.settled[s + h]) continue;
      const e = xrev[s + h] - xrt[s];
      if (Number.isFinite(e)) errors[j][s] = e;
    }
  }

  const sigma: (number[][] | null)[] = new Array(n).fill(null);
  const chol: (number[][] | null)[] = new Array(n).fill(null);
  const cfgFirst = monthDiff(cal.start, MEAS.firstEstimate);
  const mean = new Float64Array(N_AXES);
  const co = new Float64Array(N_AXES * N_AXES);
  const e = new Float64Array(N_AXES);
  const d = new Float64Array(N_AXES);
  let count = 0;
  let first = -1;
  for (let t = 0; t < n; t++) {
    const s = t - lag;
    if (s >= 0) {
      let ok = true;
      for (let j = 0; j < N_AXES; j++) {
        e[j] = errors[j][s];
        if (!Number.isFinite(e[j])) ok = false;
      }
      if (ok) {
        count++;
        for (let j = 0; j < N_AXES; j++) {
          d[j] = e[j] - mean[j];
          mean[j] += d[j] / count;
        }
        for (let i = 0; i < N_AXES; i++) for (let j = 0; j < N_AXES; j++) co[i * N_AXES + j] += d[i] * (e[j] - mean[j]);
      }
    }
    if (count < MEAS.minMonths || t < cfgFirst) continue;
    const S: number[][] = [];
    for (let i = 0; i < N_AXES; i++) {
      const row: number[] = [];
      for (let j = 0; j < N_AXES; j++) {
        // Symmetrise: the Welford co-moment is symmetric up to rounding.
        row.push((co[i * N_AXES + j] + co[j * N_AXES + i]) / 2 / (count - 1));
      }
      S.push(row);
    }
    const L = cholesky(S);
    if (!L) throw new Error(`measurementModel: Σ at ${cal.months[t]} is not positive definite (${count} error months); check the revised axes`);
    sigma[t] = S;
    chol[t] = L;
    if (first < 0) first = t;
  }
  if (first > 0) {
    for (let t = 0; t < first; t++) {
      sigma[t] = sigma[first];
      chol[t] = chol[first];
    }
  }
  return { errors, sigma, chol, firstEstimate: first };
}

// ---------------------------------------------------------------- Halton cell probabilities

let NORMALS: Float64Array | null = null;

/**
 * The fixed quasi-random standard normals: Halton points with indices
 * firstIndex .. firstIndex + points − 1 (1..4096) in bases [2, 3, 5, 7]
 * (linalg.haltonPoints), each coordinate mapped through linalg.normInv.
 * Row-major Float64Array of points × 4. Computed once and reused (do not
 * mutate).
 */
export function haltonNormals(): Float64Array {
  if (NORMALS) return NORMALS;
  const { points, bases, firstIndex } = MEAS.halton;
  const u = haltonPoints(points, bases, firstIndex);
  const out = new Float64Array(points * N_AXES);
  for (let p = 0; p < points; p++) for (let j = 0; j < N_AXES; j++) out[p * N_AXES + j] = normInv(u[p][j]);
  NORMALS = out;
  return out;
}

/**
 * Mass of N(x, Σ) in each of the 16 sign cells: the share of the points x +
 * L·z (L = Cholesky factor, z = haltonNormals rows) falling in each cell.
 * Sums to 1 exactly (counts / points, points a power of 2). A diagonal Σ
 * reproduces the product of Φ(x_j / σ_j) within Halton error (unit test).
 */
export function cellProbabilities(x: readonly number[], chol: readonly (readonly number[])[], normals: Float64Array): Float64Array {
  const P = normals.length / N_AXES;
  const counts = new Float64Array(N_CELLS);
  const L = chol;
  const th = AXIS_THRESHOLD;
  for (let p = 0; p < P; p++) {
    const o = p * N_AXES;
    let cell = 0;
    for (let i = 0; i < N_AXES; i++) {
      let v = x[i];
      const Li = L[i];
      for (let k = 0; k <= i; k++) v += Li[k] * normals[o + k];
      if (v >= th[i]) cell |= 1 << i;
    }
    counts[cell]++;
  }
  for (let c = 0; c < N_CELLS; c++) counts[c] /= P;
  return counts;
}

/** The 8 name probabilities (NAME_IDS order, summing to 1) and the 4 axis marginals P(axis ≥ 0) from 16 cell masses. */
export function namesFromCells(cells: Float64Array): { names: number[]; axisP: number[] } {
  const names = new Array<number>(N_NAMES).fill(0);
  const axisP = new Array<number>(N_AXES).fill(0);
  for (let c = 0; c < N_CELLS; c++) {
    const m = cells[c];
    names[CELL_NAME[c]] += m;
    for (let j = 0; j < N_AXES; j++) if ((c >> j) & 1) axisP[j] += m;
  }
  return { names, axisP };
}

/** Name probabilities of a 4-axis reading x under the Cholesky factor L (convenience). */
function namesAt(x: readonly number[], L: readonly (readonly number[])[], normals: Float64Array): { names: number[]; axisP: number[] } {
  return namesFromCells(cellProbabilities(x, L, normals));
}

/**
 * Memberships over the calendar from axis values (a panel's 4 axes: the
 * realtime panel for the official ribbon, the latest panel for the hindsight
 * ribbon, panel.alt for frame sensitivity) and the measurement model (Σ_t of
 * the same month t in every case). NaN where any axis is NaN or no Σ exists.
 * flagged = 1 where a defined month used the stand-in Σ (t < firstEstimate).
 */
export function memberships(axes: Record<RegimeAxis, Vec>, model: MeasurementModel): Memberships {
  const n = model.chol.length;
  const names: Vec[] = NAME_IDS.map(() => new Float64Array(n).fill(NaN));
  const axisP: Vec[] = REGIME_AXES.map(() => new Float64Array(n).fill(NaN));
  const flagged = new Uint8Array(n);
  const normals = haltonNormals();
  const cols = REGIME_AXES.map((a) => {
    const v = axes[a];
    if (!v || v.length !== n) throw new Error(`memberships: axis ${a} missing or not on the model's calendar`);
    return v;
  });
  const x = new Array<number>(N_AXES);
  for (let t = 0; t < n; t++) {
    const L = model.chol[t];
    if (!L) continue;
    let ok = true;
    for (let j = 0; j < N_AXES; j++) {
      x[j] = cols[j][t];
      if (!Number.isFinite(x[j])) ok = false;
    }
    if (!ok) continue;
    const r = namesAt(x, L, normals);
    for (let k = 0; k < N_NAMES; k++) names[k][t] = r.names[k];
    for (let j = 0; j < N_AXES; j++) axisP[j][t] = r.axisP[j];
    if (model.firstEstimate >= 0 && t < model.firstEstimate) flagged[t] = 1;
  }
  return { names, axisP, flagged };
}

/** The 4 axes of a panel as a record (convenience for memberships()). alt = true takes the frame-sensitivity coordinates (g_lvl, i_lvl) from panel.alt. */
export function panelAxes(panel: StatePanel, alt?: boolean): Record<RegimeAxis, Vec> {
  const altCoords = new Set<CoordId>(CONFIG.regimes.frameSensitivity.coords);
  const out = {} as Record<RegimeAxis, Vec>;
  for (const a of REGIME_AXES) {
    const v = alt && altCoords.has(a) ? panel.alt[a] : panel.z[a];
    if (!v) throw new Error(`panelAxes: ${alt && altCoords.has(a) ? "panel.alt" : "panel.z"} has no ${a}`);
    out[a] = v;
  }
  return out;
}

/**
 * The published real-time ribbon (spec 3.8, 6.5 "history is not rewritten"):
 * the real-time names, with every month that has a live-log entry replaced by
 * the logged memberships (never recomputed). Returns [8] Vec in NAME_IDS order
 * (copies; the input is not modified).
 */
export function publishedNames(realtime: Memberships, log: RegimeLog | null, cal: { start: Month; n: number }): Vec[] {
  const out = realtime.names.map((v) => Float64Array.from(v));
  if (!log) return out;
  for (const entry of log.entries) {
    const t = monthDiff(cal.start, entry.decisionMonth);
    if (t < 0 || t >= cal.n) continue;
    for (let k = 0; k < N_NAMES; k++) out[k][t] = entry.names[NAME_IDS[k]];
  }
  return out;
}

// ---------------------------------------------------------------- headline (spec 3.2)

/** Word of P(direction axis ≥ 0) (config regimes.direction). */
export function directionWord(p: number): "rising" | "flat" | "falling" {
  const d = CONFIG.regimes.direction;
  return p >= d.risingAt ? "rising" : p <= d.fallingAt ? "falling" : "flat";
}

/**
 * Headline at D from the published ribbon (config regimes.headline,
 * direction). Months whose memberships are undefined (shutdown months) are
 * skipped: "previous month" below means the previous DEFINED month, as the
 * history file carries undefined months forward. The ribbon starts at
 * regimes.historyFrom.
 * - modal = argmax name at D (ties: first in NAME_IDS order);
 * - mixed = p_modal < mixedBelow (the page shows the runner-up from names);
 * - since = the most recent month m ≤ D with p_modal(m) ≥ sinceLevel and
 *   p_modal(previous) < sinceLevel (or m the first ribbon month), PROVIDED it
 *   lies inside the current run of months in which the name is modal;
 *   otherwise (the name never reached sinceLevel, or only in an earlier,
 *   separate stint as modal) the first month of that current run. When
 *   p_modal(D) ≥ sinceLevel this is exactly the last upward crossing;
 * - alert = text when the modal name has been ≥ alertLevel for exactly
 *   alertMonths consecutive months ending at D and the month before that run
 *   had a different modal name: "Regime change: <Label> has led above 50% for
 *   2 months (was <Previous label>)"; else null;
 * - inflationDir = { p: P(i_mom ≥ 0) at D, word: rising ≥ risingAt, falling ≤
 *   fallingAt, else flat }.
 * Throws when the memberships at D are undefined (the official month
 * guarantees all four axes).
 */
export function headline(
  published: readonly Vec[],
  axisP: readonly Vec[],
  cal: { months: readonly Month[] },
  t: number,
): { modal: NameId; since: Month; mixed: boolean; alert: string | null; inflationDir: { p: number; word: "rising" | "flat" | "falling" } } {
  const H = CONFIG.regimes.headline;
  const m = modalIndexAt(published, t);
  if (m < 0) throw new Error(`headline: memberships undefined at ${cal.months[t]}`);
  const modal = NAME_IDS[m];
  const pm = published[m];
  const start = Math.max(0, monthDiff(cal.months[0], CONFIG.regimes.historyFrom));

  // Defined months from the ribbon start to t, newest first.
  const defined: number[] = [];
  for (let u = t; u >= start; u--) if (definedAt(published, u)) defined.push(u);

  // Current run of months in which the name is modal.
  let runStart = t;
  for (const u of defined) {
    if (modalIndexAt(published, u) !== m) break;
    runStart = u;
  }
  // Most recent upward crossing of sinceLevel (or the first ribbon month at or above it).
  let crossing = -1;
  for (let k = 0; k < defined.length; k++) {
    const u = defined[k];
    if (!(pm[u] >= H.sinceLevel)) continue;
    const prev = k + 1 < defined.length ? defined[k + 1] : -1;
    if (prev < 0 || pm[prev] < H.sinceLevel) {
      crossing = u;
      break;
    }
  }
  const since = cal.months[crossing >= runStart ? crossing : runStart];

  // Alert: exactly alertMonths defined months ≥ alertLevel ending at t, and a different modal name before that run.
  let alert: string | null = null;
  let run = 0;
  while (run < defined.length && pm[defined[run]] >= H.alertLevel) run++;
  if (run === H.alertMonths && run < defined.length) {
    const before = modalIndexAt(published, defined[run]);
    if (before >= 0 && before !== m) {
      alert = `Regime change: ${nameLabel(modal)} has led above ${Math.round(100 * H.alertLevel)}% for ${H.alertMonths} months (was ${nameLabel(NAME_IDS[before])})`;
    }
  }

  const p = axisP[DIRECTION_AXIS][t];
  if (!Number.isFinite(p)) throw new Error(`headline: P(${CONFIG.regimes.direction.axis} ≥ 0) undefined at ${cal.months[t]}`);
  return { modal, since, mixed: pm[t] < H.mixedBelow, alert, inflationDir: { p, word: directionWord(p) } };
}

// ---------------------------------------------------------------- calibration (spec 3.1)

/**
 * Spec 3.1 calibration, per axis: over months s from calibration.start to
 * D − endLag where P_axis(s) and the realised revised reading are defined, a
 * logit (linalg.logitFit, probabilities clamped by macroOutcomes.logitClamp)
 * of 1[revised.x[a][s + 3] ≥ threshold] on [1, logit P_axis(s)]; slope = the
 * second coefficient. bins: macroOutcomes.reliabilityBins edges (display
 * only; lo inclusive, hi exclusive, the last bin includes 1), each non-empty
 * bin { p: mean forecast, freq: realised share, n }. An axis whose fit is
 * impossible (no data, one class only, singular) is omitted, so displayMode
 * reads it as uncalibrated ("words").
 */
export function calibrate(realtime: Memberships, revised: { x: Record<RegimeAxis, Vec> }, cal: { months: readonly Month[] }, D: number): AxisCalibration[] {
  const c = MEAS.calibration;
  const h = MEAS.horizon;
  const [lo, hi] = CONFIG.macroOutcomes.logitClamp;
  const edges = CONFIG.macroOutcomes.reliabilityBins;
  const from = Math.max(0, monthDiff(cal.months[0], c.start));
  const to = D - c.endLag;
  const out: AxisCalibration[] = [];
  for (let j = 0; j < N_AXES; j++) {
    const a = REGIME_AXES[j];
    const P = realtime.axisP[j];
    const xr = revised.x[a];
    const X: number[][] = [];
    const y: number[] = [];
    const ps: number[] = [];
    for (let s = from; s <= to; s++) {
      if (s + h >= xr.length) break;
      const p = P[s];
      const v = xr[s + h];
      if (!Number.isFinite(p) || !Number.isFinite(v)) continue;
      const yy = v >= AXIS_THRESHOLD[j] ? 1 : 0;
      X.push([1, logit(p, lo, hi)]);
      y.push(yy);
      ps.push(p);
    }
    let ones = 0;
    for (const v of y) ones += v;
    if (y.length < 3 || ones === 0 || ones === y.length) continue;
    const fit = logitFit(X, y);
    if (!fit || !Number.isFinite(fit.coef[1])) continue;
    const bins: AxisCalibration["bins"] = [];
    for (let b = 0; b + 1 < edges.length; b++) {
      const bLo = edges[b];
      const bHi = edges[b + 1];
      const last = b + 2 === edges.length;
      let sp = 0;
      let sy = 0;
      let nb = 0;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p >= bLo && (p < bHi || (last && p <= bHi))) {
          sp += p;
          sy += y[i];
          nb++;
        }
      }
      if (nb) bins.push({ p: sp / nb, freq: sy / nb, n: nb });
    }
    out.push({ axis: a, slope: fit.coef[1], bins });
  }
  return out;
}

/** "numeric" when the slopes of every axis the names use (g_lvl, g_mom, i_lvl) lie in calibration.slopeBand, else "words" (a missing axis counts as outside). */
export function displayMode(calibration: readonly AxisCalibration[]): "numeric" | "words" {
  const [lo, hi] = MEAS.calibration.slopeBand;
  const used: CoordId[] = [CONFIG.regimes.phaseAxes.level, CONFIG.regimes.phaseAxes.momentum, CONFIG.regimes.inflationAxis];
  for (const a of used) {
    const row = calibration.find((c) => c.axis === a);
    if (!row || !(row.slope >= lo && row.slope <= hi)) return "words";
  }
  return "numeric";
}

/** The word bin of a probability (config measurement.wordBins: lo inclusive, hi exclusive, the last bin includes 1). */
export function probabilityWord(p: number): string {
  const bins = MEAS.wordBins;
  for (let b = 0; b < bins.length; b++) {
    const last = b === bins.length - 1;
    if (p >= bins[b].lo && (p < bins[b].hi || (last && p <= bins[b].hi))) return bins[b].word;
  }
  return "n/a";
}

// ---------------------------------------------------------------- frame sensitivity (spec 3.4)

function axesVector(axes: Record<RegimeAxis, Vec>, t: number): number[] {
  return REGIME_AXES.map((a) => axes[a][t]);
}

/**
 * Spec 3.4: the named-regime distribution at D with the frameSensitivity
 * coordinates (g_lvl, i_lvl) taken from panel.alt (expanding frame) and the
 * other axes unchanged, same Σ_D. Returns its modal name and probability
 * (the page line's frameNote is config regimes.frameSensitivity.frameNote,
 * capitalised by runRegimes).
 */
export function frameSensitivity(panel: StatePanel, model: MeasurementModel, t: number): { modal: NameId; p: number } {
  const L = model.chol[t];
  const x = axesVector(panelAxes(panel, true), t);
  if (!L || x.some((v) => !Number.isFinite(v))) throw new Error(`frameSensitivity: expanding-frame axes or Σ undefined at ${panel.cal.months[t]}`);
  const { names } = namesAt(x, L, haltonNormals());
  const k = modalOfNames(names);
  return { modal: NAME_IDS[k], p: names[k] };
}

// ---------------------------------------------------------------- flips (spec 3.8)

/** The smallest move of one axis that changes the modal name (z units), with the new modal name. */
export type FlipMove = { axis: RegimeAxis; dz: number; to: NameId };

/**
 * The scan behind flipDistances, on a 4-axis reading x with Cholesky factor
 * L: for each axis in config regimes.flips.axes, δ = ±step, ±2·step, … up to
 * the range ends (smallest |δ| first, negative before positive at equal
 * size), holding the other axes; the first δ whose modal name differs from
 * the modal name at x is that axis's flip. Moves that would take the axis
 * beyond the robust-z clip (±3) are skipped: a coordinate is a mean of
 * clipped z and cannot get there. Returned sorted by |δ| (then axis order);
 * empty when no axis flips within the range.
 */
export function flipScan(x: readonly number[], L: readonly (readonly number[])[], normals: Float64Array = haltonNormals()): FlipMove[] {
  const { range, step } = CONFIG.regimes.flips;
  const clip = CONFIG.robustZ.clip;
  const base = modalOfNames(namesAt(x, L, normals).names);
  const kNeg = Math.floor(-range[0] / step + 1e-9);
  const kPos = Math.floor(range[1] / step + 1e-9);
  const out: FlipMove[] = [];
  const xs = x.slice();
  for (const axis of CONFIG.regimes.flips.axes) {
    const j = axisIndex(axis);
    for (let k = 1; k <= Math.max(kNeg, kPos); k++) {
      let found = false;
      for (const sgn of [-1, 1]) {
        if ((sgn < 0 && k > kNeg) || (sgn > 0 && k > kPos)) continue;
        const dz = sgn * k * step;
        const v = x[j] + dz;
        if (v < -clip || v > clip) continue;
        xs[j] = v;
        const m = modalOfNames(namesAt(xs, L, normals).names);
        xs[j] = x[j];
        if (m !== base) {
          out.push({ axis: axis as RegimeAxis, dz, to: NAME_IDS[m] });
          found = true;
          break;
        }
      }
      if (found) break;
    }
  }
  const order = (a: FlipMove) => axisIndex(a.axis);
  return out.sort((a, b) => Math.abs(a.dz) - Math.abs(b.dz) || order(a) - order(b));
}

/**
 * Spec 3.8 flip distances at D: flipScan on the real-time axes at t with Σ_t,
 * each flip reported as move = state.zMoveToNative text plus " (→ <New
 * label>)", nextRelease from it; sorted by |δ| (closest first). "not close"
 * (config notClose) when no axis flips within the range.
 */
export function flipDistances(panel: StatePanel, model: MeasurementModel, t: number, runDate: string): Flip[] | "not close" {
  const L = model.chol[t];
  const x = axesVector(panelAxes(panel), t);
  if (!L || x.some((v) => !Number.isFinite(v))) throw new Error(`flipDistances: axes or Σ undefined at ${panel.cal.months[t]}`);
  const moves = flipScan(x, L);
  if (!moves.length) return CONFIG.regimes.flips.notClose as "not close";
  return moves.map((f) => {
    const nm = zMoveToNative(panel, f.axis, f.dz, t, runDate);
    return { coord: f.axis, move: `${nm.text} (→ ${nameLabel(f.to)})`, nextRelease: nm.nextRelease };
  });
}

// ---------------------------------------------------------------- chips (spec 3.3)

type ZWords = { upAt: number; downAt: number; words: { up: string; mid: string; down: string } };

/** zThreshold word: ≥ upAt up, ≤ downAt down, else mid. */
export function zThresholdWord(c: ZWords, z: number): string {
  return z >= c.upAt ? c.words.up : z <= c.downAt ? c.words.down : c.words.mid;
}

function chipCfg<K extends ChipConfig["kind"]>(kind: K, id?: string): Extract<ChipConfig, { kind: K }> {
  const c = CONFIG.chips.list.find((x) => x.kind === kind && (id === undefined || x.id === id));
  if (!c) throw new Error(`config chips has no ${kind} chip${id ? ` ${id}` : ""}`);
  return c as Extract<ChipConfig, { kind: K }>;
}

/** Stress word by bands of mean(s_vol, s_credit) z: the first band with below null or z < below. */
export function stressWord(z: number): string {
  const c = chipCfg("meanZBands");
  for (const b of c.bands) if (b.below === null || z < b.below) return b.word;
  return c.bands[c.bands.length - 1].word;
}

/** Priced-path word from the market-implied 12-month change in bp. */
export function pricedPathWord(bp: number): string {
  return zThresholdWord(chipCfg("nativeThreshold"), bp);
}

/** Pricing-gap word: "markets price stronger"/"weaker" by the sign of the gap when flagged, else "in line". */
export function gapWord(flagged: boolean, gap: number): string {
  return flagged ? (gap < 0 ? "markets price weaker" : "markets price stronger") : "in line";
}

/** Novelty word: up at or above upAt percentile, else mid. */
export function noveltyWord(pct: number): string {
  const c = chipCfg("percentile");
  return pct >= c.upAt ? c.words.up : c.words.mid;
}

/** "1st", "2nd", "3rd", "11th", "62nd". */
function ordinal(k: number): string {
  const r100 = k % 100;
  const r10 = k % 10;
  const suffix = r100 >= 11 && r100 <= 13 ? "th" : r10 === 1 ? "st" : r10 === 2 ? "nd" : r10 === 3 ? "rd" : "th";
  return `${k}${suffix}`;
}

/** A FilledSeries/monthly book series' value at month m (NaN when absent). */
function bookValue(book: SeriesBook, id: string, m: Month): number {
  const s = book.series[id];
  if (!s || s.kind !== "monthly") return NaN;
  const i = monthDiff(s.data.start, m);
  return i >= 0 && i < s.data.values.length ? s.data.values[i] : NaN;
}

/** The policy chip's native sentence: real fed funds from its two inputs, the core CPI observation month and the neutral band. */
function policyNative(c: Extract<ChipConfig, { id: "policy" }>, panel: StatePanel, book: SeriesBook, t: number): string {
  const D = panel.cal.months[t];
  const coord = c.coords[0];
  const member = coordinate(coord).members[0];
  const realRaw = panel.members[coord]?.[0]?.raw[t];
  const band = `against a ${fmtNum(c.neutralBandPct[0], 1)}–${fmtNum(c.neutralBandPct[1], 1)}% neutral band`;
  if (member.combine.kind === "difference" && member.inputs.length === 2 && Number.isFinite(realRaw)) {
    const [ffIn, coreIn] = member.inputs;
    const ff = bookValue(book, ffIn.series, addMonths(D, -ffIn.obsLag));
    if (Number.isFinite(ff)) {
      const core = ff - (realRaw as number);
      // Display the parts at 1 dp and the difference of the displayed parts, so the sentence adds up.
      const ff1 = Math.round(ff * 10) / 10;
      const core1 = Math.round(core * 10) / 10;
      const real1 = ff1 - core1;
      return `Real fed funds ${fmtNum(real1, 1)}% (fed funds ${fmtNum(ff1, 1)}% ${MINUS} core CPI ${fmtNum(core1, 1)}%, ${monthAbbr(addMonths(D, -coreIn.obsLag))}) ${band}`;
    }
  }
  return `${nativeReading(panel, coord, t).text} ${band}`;
}

/** The priced-path native sentence: "+40 bp over 12 months priced (1y Treasury − fed funds, Nov month-end); 2y − fed funds +25 bp". */
function pricedPathNative(c: Extract<ChipConfig, { kind: "nativeThreshold" }>, bp: number, book: SeriesBook, D: Month): string {
  const row = CONFIG.pricing.rows.find((r) => r.id === pricingIdOf(c.source));
  if (!row) throw new Error(`chip ${c.id}: no pricing row for ${c.source}`);
  const months = row.outcome.months;
  let s = `${fmtSigned(bp, 0)} bp over ${months} months priced (1y Treasury ${MINUS} fed funds, ${monthAbbr(D)} month-end)`;
  if (c.context.length >= 2) {
    const ctx = (bookValue(book, c.context[0], D) - bookValue(book, c.context[1], D)) * 100;
    if (Number.isFinite(ctx)) s += `; 2y ${MINUS} fed funds ${fmtSigned(ctx, 0)} bp`;
  }
  return s;
}

/** The pricing row a pricingGap chip reads (its config source "pricing.<id>"). */
function pricingIdOf(source: string): PricingId {
  const id = source.split(".")[1];
  if (!CONFIG.pricing.rows.some((r) => r.id === id)) throw new Error(`chip source ${source} names no pricing row`);
  return id as PricingId;
}

/**
 * The chip row at D in config chips.list order (spec 3.3):
 * - zThreshold (policy, valuationEq/Bond/Credit): z of the coordinate, word by
 *   upAt/downAt (≥ upAt up, ≤ downAt down), native: policy "Real fed funds
 *   x% (fed funds y% − core CPI z%, Oct) against a 0.5–1.5% neutral band"
 *   (the parts at 1 dp, real = their difference), valuation the coordinate's
 *   state.nativeReading text; obsMonth = realtime.mainObsMonth;
 * - pricedPath: z null; the policy row's pure market-implied 12-month change
 *   (pricing.pricedPath at D, bp): ≥ upAt "pricing hikes", ≤ downAt "pricing
 *   cuts", else "on hold"; native "+40 bp over 12 months priced (1y Treasury
 *   − fed funds, Nov month-end); 2y − fed funds +25 bp" (the context clause
 *   from the book's DGS2 and FEDFUNDS at D, omitted when missing); "n/a" when
 *   the implied change is undefined;
 * - stress: z = mean(s_vol, s_credit), word by bands; native "Realised
 *   volatility x%/yr; Baa − Aaa ±y bp over 3 months" (nativeReading of each);
 * - pricingGap rows: z null; word "markets price stronger" / "markets price
 *   weaker" when flagged (by the sign of the gap), else "in line"; native
 *   "Gap +0.3 pp (markets plus data vs data alone)" (pp 1 dp, bp 0 dp);
 *   obsMonth = the row's level observation month (pricing.levelObsMonth);
 * - novelty: z null; word up/mid at upAt percentile; native "<pct> percentile
 *   of past distances" (ordinal, e.g. "62nd").
 */
export function buildChips(args: { panel: StatePanel; book: SeriesBook; pricing: PricingResult; analog: AnalogResult; t: number }): Chip[] {
  const { panel, book, pricing, analog, t } = args;
  const D = panel.cal.months[t];
  const out: Chip[] = [];
  for (const c of CONFIG.chips.list) {
    switch (c.kind) {
      case "zThreshold": {
        const coord = c.coords[0];
        const z = panel.z[coord][t];
        const native = c.id === "policy" ? policyNative(c, panel, book, t) : nativeReading(panel, coord, t).text;
        out.push({ id: c.id, label: c.label, word: Number.isFinite(z) ? zThresholdWord(c, z) : "n/a", z: Number.isFinite(z) ? z : null, native, obsMonth: mainObsMonth(coord, D) });
        break;
      }
      case "nativeThreshold": {
        const bp = pricedPath(pricing, t);
        const ok = Number.isFinite(bp);
        out.push({ id: c.id, label: c.label, word: ok ? pricedPathWord(bp) : "n/a", z: null, native: ok ? pricedPathNative(c, bp, book, D) : "n/a", obsMonth: D });
        break;
      }
      case "meanZBands": {
        let sum = 0;
        for (const id of c.coords) sum += panel.z[id][t];
        const z = sum / c.coords.length;
        const ok = Number.isFinite(z);
        const native = c.coords.map((id) => nativeReading(panel, id, t).text).join("; ");
        out.push({ id: c.id, label: c.label, word: ok ? stressWord(z) : "n/a", z: ok ? z : null, native, obsMonth: mainObsMonth(c.coords[0], D) });
        break;
      }
      case "pricingGap": {
        const id = pricingIdOf(c.source);
        const run = pricing.runs[id];
        const prep = pricing.prepared[id];
        const gap = run.gap[t];
        const flagged = run.flagged[t] === 1;
        const ok = Number.isFinite(gap);
        const unit = prep.unit;
        const native = ok ? `Gap ${fmtSigned(gap, unit === "bp" ? 0 : 1)} ${unit} (markets plus data vs data alone)` : "n/a";
        out.push({ id: c.id, label: c.label, word: ok ? gapWord(flagged, gap) : "n/a", z: null, native, obsMonth: levelObsMonth(prep, panel.cal, t) });
        break;
      }
      case "percentile": {
        const pct = analog.novelty.pct[t];
        const ok = Number.isFinite(pct);
        out.push({ id: c.id, label: c.label, word: ok ? noveltyWord(pct) : "n/a", z: null, native: ok ? `${ordinal(Math.round(pct))} percentile of past distances` : "n/a", obsMonth: D });
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- why-line chips (spec 3.7, 4.6)

const BLOCK_WORDS: Partial<Record<BlockId, { up: string; mid: string; down: string }>> = {
  growth: { up: "improving", mid: "flat", down: "slowing" },
  inflation: { up: "heating", mid: "flat", down: "cooling" },
  policy: { up: "tightening", mid: "flat", down: "easing" },
  pricing: { up: "firming", mid: "flat", down: "softening" },
};

/**
 * The chip text of a why line (spec 3.7, 4.6): "<Block label> · <word>". Word
 * for growth "improving"/"flat"/"slowing", inflation "heating"/"flat"/
 * "cooling", policy "tightening"/"flat"/"easing", pricing
 * "firming"/"flat"/"softening" by the line coordinate's z (≥ upAt / between /
 * ≤ downAt of the policy chip, the chips' zThreshold convention: ±0.5);
 * valuation: valuationWord when given, else the valuation chips' words
 * (cheap/fair/rich) by z; stress: the stress chip's band word of z.
 * ("Trend · rising/falling" lines are built by score.ts from the sign of TR
 * raw.)
 */
export function whyChip(block: BlockId, z: number, valuationWord?: string): string {
  const label = CONFIG.blocks.list.find((b) => b.id === block)?.label ?? capitalise(block);
  let word: string;
  if (block === "valuation") {
    word = valuationWord ?? zThresholdWord(chipCfg("zThreshold", "valuationEq"), z);
  } else if (block === "stress") {
    word = stressWord(z);
  } else {
    const policy = chipCfg("zThreshold", "policy");
    word = zThresholdWord({ upAt: policy.upAt, downAt: policy.downAt, words: BLOCK_WORDS[block]! }, z);
  }
  return `${label} · ${word}`;
}

// ---------------------------------------------------------------- everything at D

/**
 * Everything regimes contributes, in one call for the build: measurement
 * model, real-time and hindsight memberships, the published ribbon,
 * calibration, and regime-now.regime (minus analogs, novelty, forward12) at
 * D: names (labels from config, full precision), modal, since, mixed,
 * inflationDir, display, alert, chips, frameNote (config, capitalised),
 * altFrame, flips, measurementCov (Σ_D in REGIME_AXES order). model and
 * realtime may be passed in when the build computed them already (ENGINE.md
 * section 1); they are recomputed otherwise.
 */
export function runRegimes(args: {
  book: SeriesBook;
  panel: StatePanel;
  panelLatest: StatePanel;
  revised: { x: Record<RegimeAxis, Vec>; settled: Uint8Array };
  pricing: PricingResult;
  analog: AnalogResult;
  log: RegimeLog | null;
  runDate: string;
  model?: MeasurementModel;
  realtime?: Memberships;
}): RegimeResult {
  const { book, panel, panelLatest, revised, pricing, analog, log, runDate } = args;
  const cal = panel.cal;
  const t = cal.n - 1;
  const model = args.model ?? measurementModel(panel, revised);
  const realtime = args.realtime ?? memberships(panelAxes(panel), model);
  const hindsight = memberships(panelAxes(panelLatest), model);
  const published = publishedNames(realtime, log, cal);
  const calibration = calibrate(realtime, revised, cal, t);
  const head = headline(published, realtime.axisP, cal, t);
  const sigmaD = model.sigma[t];
  if (!sigmaD) throw new Error(`runRegimes: no measurement covariance at ${cal.months[t]}`);
  return {
    model,
    realtime,
    hindsight,
    published,
    calibration,
    now: {
      names: NAME_IDS.map((id, k) => ({ id, label: nameLabel(id), p: published[k][t] })),
      modal: head.modal,
      since: head.since,
      mixed: head.mixed,
      inflationDir: head.inflationDir,
      display: displayMode(calibration),
      alert: head.alert,
      chips: buildChips({ panel, book, pricing, analog, t }),
      frameNote: capitalise(CONFIG.regimes.frameSensitivity.frameNote),
      altFrame: frameSensitivity(panel, model, t),
      flips: flipDistances(panel, model, t, runDate),
      measurementCov: sigmaD.map((row) => row.slice()),
    },
  };
}

/** Months flagged as using the stand-in Σ (descriptive history). Convenience for tests. */
export function flaggedMonths(m: Memberships): Flags {
  return m.flagged;
}
