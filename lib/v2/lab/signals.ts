// Signals of the Signals v2 lab's trial grid (research/v2/grid-1.json "about";
// research/v2/PROTOCOL.md sections 4 and 5). A signal maps a panel to one score
// per member and calendar index; the score at index t uses data through month t
// only (returns dated t and earlier, inputs known at the end of t). NaN where a
// score is unknown. Pure; no I/O.
//
//   mom_s_k    the compounded excess return over months t−k+1−s .. t−s
//              (s = 1 skips the latest month: P1, P2 and P7)
//   rev_a_b    minus the compounded excess return over months t−b+1 .. t−a
//              (rev_12_60: t−59 .. t−12, the value proxy)
//   carry      the member's "carry" input at t (P3 short-rate differential,
//              P4 term spread)
//   combo      the equal-weight average of the panel's other family-A grid
//              signals (COMBO_COMPONENTS), each standardised across members
//              each month; a component missing for a member-month is skipped
//   trend_k    mom_0_k used directionally: the member's own k-month excess
//              return (v1's rung-1 trend has the same sign), not standardised
//              across members (crossSectional false: forecast.ts standardises
//              it by the member's own expanding mean and sd, amendment A4)
//   slope_a_b  the a-maturity minus the b-maturity yield at t (P5: 10y − 2y),
//              the same for every member; directional (crossSectional false,
//              as trend)
//
// Compounding: prod(1 + x) − 1 over the window's monthly excess returns. It has
// the sign of the cumulative log excess return that v1's trend uses. A window
// with any missing month, or one that starts before index 0, gives NaN.

import type { Member, Panel, PanelId } from "../types.ts";

export type SignalDef =
  | { kind: "mom"; skip: number; months: number }
  | { kind: "rev"; near: number; far: number }
  | { kind: "trend"; months: number }
  | { kind: "input"; key: string }
  | { kind: "slope"; long: string; short: string }
  | { kind: "combo" };

/**
 * The components of each panel's combo: its other family-A signals in
 * research/v2/grid-1.json (signals.test.ts checks the two agree). P5 has no
 * combo.
 */
export const COMBO_COMPONENTS: Readonly<Partial<Record<PanelId, readonly string[]>>> = {
  P1: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
  P2: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
  P3: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "carry"],
  P4: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "carry"],
  P6: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60"],
  P7: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
};

/** The input key a slope signal reads first; otherwise it is built from the members' "yield" inputs. */
export const YIELD_INPUT = "yield";

const POS = /^[1-9]\d*$/;
const NONNEG = /^(0|[1-9]\d*)$/;

/** Parse a signal id; throws on an id outside the grammar above. */
export function parseSignal(id: string): SignalDef {
  const parts = id.split("_");
  if (parts[0] === "mom" && parts.length === 3 && NONNEG.test(parts[1]) && POS.test(parts[2])) return { kind: "mom", skip: Number(parts[1]), months: Number(parts[2]) };
  if (parts[0] === "rev" && parts.length === 3 && NONNEG.test(parts[1]) && POS.test(parts[2]) && Number(parts[2]) > Number(parts[1])) return { kind: "rev", near: Number(parts[1]), far: Number(parts[2]) };
  if (parts[0] === "trend" && parts.length === 2 && POS.test(parts[1])) return { kind: "trend", months: Number(parts[1]) };
  if (id === "carry") return { kind: "input", key: "carry" };
  if (id === "combo") return { kind: "combo" };
  if (parts[0] === "slope" && parts.length === 3 && parts[1] && parts[2] && parts[1] !== parts[2]) return { kind: "slope", long: parts[1], short: parts[2] };
  throw new Error(`signals: unknown signal id "${id}"`);
}

/** False for the directional signals (trend, slope), whose score is standardised by each member's own expanding mean and sd (forecast.ts, amendment A4) rather than across members. */
export function isCrossSectional(id: string): boolean {
  const k = parseSignal(id).kind;
  return k !== "trend" && k !== "slope";
}

/**
 * Months of history before t a signal reads (0: month t only). mom_s_k reads
 * back to t − (s + k − 1), rev_a_b to t − (b − 1), trend_k to t − (k − 1).
 */
export function signalLookback(id: string, panel?: PanelId): number {
  const d = parseSignal(id);
  switch (d.kind) {
    case "mom":
      return d.skip + d.months - 1;
    case "rev":
      return d.far - 1;
    case "trend":
      return d.months - 1;
    case "input":
    case "slope":
      return 0;
    case "combo":
      return Math.max(0, ...comboComponents(panel).map((c) => signalLookback(c, panel)));
  }
}

/** The combo components for a panel (COMBO_COMPONENTS); throws when the panel has none. */
export function comboComponents(panel: PanelId | undefined, override?: readonly string[]): readonly string[] {
  const c = override ?? (panel ? COMBO_COMPONENTS[panel] : undefined);
  if (!c || !c.length) throw new Error(`signals: no combo components for panel ${panel ?? "(none)"}`);
  if (c.includes("combo")) throw new Error("signals: a combo cannot contain itself");
  return c;
}

/**
 * Combo components from a grid's trial list: the panel's family-A signals
 * other than combo, in grid order, each once (for grids after grid-1).
 */
export function comboComponentsFromGrid(trials: readonly { family: string; panel: string; signal: string }[], panel: PanelId): string[] {
  const out: string[] = [];
  for (const t of trials) if (t.family === "A" && t.panel === panel && t.signal !== "combo" && !out.includes(t.signal)) out.push(t.signal);
  return out;
}

/** The compounded excess return prod(1 + x) − 1 over indices a..b inclusive; NaN when a < 0, b ≥ length or any month is missing. */
export function compounded(x: ArrayLike<number>, a: number, b: number): number {
  if (a < 0 || b >= x.length || a > b) return NaN;
  let g = 1;
  for (let k = a; k <= b; k++) {
    const v = x[k];
    if (!Number.isFinite(v)) return NaN;
    g *= 1 + v;
  }
  return g - 1;
}

/** Score at t = sign · compounded(x, t − lag − len + 1, t − lag), for every t. */
function windowed(x: Float64Array, lag: number, len: number, sign: 1 | -1): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  for (let t = 0; t < x.length; t++) {
    const v = compounded(x, t - lag - len + 1, t - lag);
    if (Number.isFinite(v)) out[t] = sign * v;
  }
  return out;
}

/**
 * Standardise across members each month: (s − mean) / sd over the members with
 * a finite score (sample sd). A month with fewer than minCount finite scores or
 * no spread is NaN for every member.
 */
export function standardiseAcross(scores: readonly Float64Array[], minCount = 2): Float64Array[] {
  const N = scores.length;
  const T = N ? scores[0].length : 0;
  const out = scores.map(() => new Float64Array(T).fill(NaN));
  for (let t = 0; t < T; t++) {
    let n = 0;
    let s = 0;
    for (let i = 0; i < N; i++) {
      const v = scores[i][t];
      if (Number.isFinite(v)) {
        n++;
        s += v;
      }
    }
    if (n < Math.max(2, minCount)) continue;
    const mean = s / n;
    let ss = 0;
    for (let i = 0; i < N; i++) {
      const v = scores[i][t];
      if (Number.isFinite(v)) ss += (v - mean) * (v - mean);
    }
    const sd = Math.sqrt(ss / (n - 1));
    if (!(sd > 0)) continue;
    for (let i = 0; i < N; i++) {
      const v = scores[i][t];
      if (Number.isFinite(v)) out[i][t] = (v - mean) / sd;
    }
  }
  return out;
}

function inputOf(m: Member, key: string, T: number, panel: Panel): Float64Array {
  const v = m.inputs[key];
  if (!v) throw new Error(`signals: panel ${panel.id} member ${m.id} has no "${key}" input`);
  if (v.length !== T) throw new Error(`signals: panel ${panel.id} member ${m.id} input "${key}" has ${v.length} months, the calendar ${T}`);
  return Float64Array.from(v);
}

function slope(panel: Panel, id: string, long: string, short: string): Float64Array[] {
  const T = panel.months.length;
  if (panel.members.every((m) => m.inputs[id])) return panel.members.map((m) => inputOf(m, id, T, panel));
  const a = panel.members.find((m) => m.id === long);
  const b = panel.members.find((m) => m.id === short);
  if (!a || !b || !a.inputs[YIELD_INPUT] || !b.inputs[YIELD_INPUT]) {
    throw new Error(`signals: panel ${panel.id} has neither a "${id}" input on every member nor "${YIELD_INPUT}" inputs on members ${long} and ${short}`);
  }
  const ya = inputOf(a, YIELD_INPUT, T, panel);
  const yb = inputOf(b, YIELD_INPUT, T, panel);
  const s = new Float64Array(T);
  for (let t = 0; t < T; t++) s[t] = ya[t] - yb[t];
  return panel.members.map(() => Float64Array.from(s));
}

/**
 * The signal's scores for every member of the panel (arrays aligned with
 * panel.members and panel.months). opts.components overrides the combo's
 * components (default COMBO_COMPONENTS[panel.id]); opts.cache shares computed
 * signals between calls.
 */
export function computeSignal(panel: Panel, id: string, opts?: { components?: readonly string[]; cache?: Map<string, Float64Array[]> }): Float64Array[] {
  const hit = opts?.cache?.get(id);
  if (hit) return hit;
  const T = panel.months.length;
  for (const m of panel.members) {
    if (m.excess.length !== T) throw new Error(`signals: panel ${panel.id} member ${m.id} has ${m.excess.length} months, the calendar ${T}`);
  }
  const d = parseSignal(id);
  let out: Float64Array[];
  switch (d.kind) {
    case "mom":
      out = panel.members.map((m) => windowed(m.excess, d.skip, d.months, 1));
      break;
    case "rev":
      out = panel.members.map((m) => windowed(m.excess, d.near, d.far - d.near, -1));
      break;
    case "trend":
      out = panel.members.map((m) => windowed(m.excess, 0, d.months, 1));
      break;
    case "input":
      out = panel.members.map((m) => inputOf(m, d.key, T, panel));
      break;
    case "slope":
      out = slope(panel, id, d.long, d.short);
      break;
    case "combo": {
      const comps = comboComponents(panel.id, opts?.components);
      const zs = comps.map((c) => standardiseAcross(computeSignal(panel, c, { cache: opts?.cache })));
      out = panel.members.map((_, i) => {
        const v = new Float64Array(T).fill(NaN);
        for (let t = 0; t < T; t++) {
          let n = 0;
          let s = 0;
          for (const z of zs) {
            const x = z[i][t];
            if (Number.isFinite(x)) {
              n++;
              s += x;
            }
          }
          if (n) v[t] = s / n;
        }
        return v;
      });
      break;
    }
  }
  opts?.cache?.set(id, out);
  return out;
}

/** Several signals of one panel, sharing work (a combo reuses its components). */
export function computeSignals(panel: Panel, ids: readonly string[], opts?: { components?: readonly string[] }): Map<string, Float64Array[]> {
  const cache = new Map<string, Float64Array[]>();
  const out = new Map<string, Float64Array[]>();
  for (const id of ids) out.set(id, computeSignal(panel, id, { components: opts?.components, cache }));
  return out;
}
