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
//              P4 term spread; P10 policy-rate differential, amendment A17;
//              P13 term spread of month t's averages, y̅10 − s̅3, amendment
//              A27, on a panel whose forecasts are issued at t + 2)
//   value      the member's "value" input at t (amendment A18: P3 and P10,
//              minus the 5-year change in the BIS real effective exchange rate)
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
// Eligibility (amendment A19): a member with an "eligible" input has no score
// (NaN, for every signal) in a month where that input is not 1. Panels
// without it (P1–P9, P11, P12) are unaffected; P10 and P13 (A26) have it.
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
 * research/v2/grid-1.json, and for P8–P11 in research/v2/grid-2.json
 * (signals.test.ts checks they agree). P5 has no combo. P3's combo is
 * grid-1's and does not take the value signal grid-2 adds to P3: changing it
 * would change a trial already in the ledger.
 */
export const COMBO_COMPONENTS: Readonly<Partial<Record<PanelId, readonly string[]>>> = {
  P1: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
  P2: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
  P3: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "carry"],
  P4: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "carry"],
  P6: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60"],
  P7: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
  // Amendment A17 (research/v2/grid-2.json):
  P8: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60"],
  P9: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
  P10: ["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "carry", "value"],
  P11: ["mom_1_12", "mom_1_6", "mom_1_3", "rev_12_60"],
};

/** The input key a slope signal reads first; otherwise it is built from the members' "yield" inputs. */
export const YIELD_INPUT = "yield";

/** Signals that read a member input of the same name (amendments A17, A18). */
export const INPUT_SIGNALS: readonly string[] = ["carry", "value"];

/**
 * Months of history before t each input signal's input reads, for the reality
 * check's reach (amendment A3): carry is the rate at t; value reads the real
 * exchange rate back to t − 67 (amendment A18).
 */
export const INPUT_LOOKBACK: Readonly<Record<string, number>> = { carry: 0, value: 67 };

/** The member input that gates every signal (amendment A19): no score where it is not 1. */
export const ELIGIBLE_INPUT = "eligible";

const POS = /^[1-9]\d*$/;
const NONNEG = /^(0|[1-9]\d*)$/;

/** Parse a signal id; throws on an id outside the grammar above. */
export function parseSignal(id: string): SignalDef {
  const parts = id.split("_");
  if (parts[0] === "mom" && parts.length === 3 && NONNEG.test(parts[1]) && POS.test(parts[2])) return { kind: "mom", skip: Number(parts[1]), months: Number(parts[2]) };
  if (parts[0] === "rev" && parts.length === 3 && NONNEG.test(parts[1]) && POS.test(parts[2]) && Number(parts[2]) > Number(parts[1])) return { kind: "rev", near: Number(parts[1]), far: Number(parts[2]) };
  if (parts[0] === "trend" && parts.length === 2 && POS.test(parts[1])) return { kind: "trend", months: Number(parts[1]) };
  if (INPUT_SIGNALS.includes(id)) return { kind: "input", key: id };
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
 * Months before t the eligibility gate of a panel reads (amendment A19 (b): P10's
 * spot volatility over t − 35 .. t). P13's gate (amendment A27) reads month
 * t's rates only, so it has none. Every score on the panel passes the gate, so
 * its lookback is at least this.
 */
export const GATE_LOOKBACK: Readonly<Partial<Record<PanelId, number>>> = { P10: 35 };

/**
 * Months of history before t a signal's score reads on a panel (0: month t
 * only), for the reality check's reach (amendment A3). mom_s_k reads back to
 * t − (s + k − 1), rev_a_b to t − (b − 1), trend_k to t − (k − 1), an input
 * signal to t − INPUT_LOOKBACK (value: 67); on a gated panel (GATE_LOOKBACK)
 * never less than the gate's window.
 */
export function signalLookback(id: string, panel?: PanelId): number {
  return Math.max(ownLookback(id, panel), panel ? (GATE_LOOKBACK[panel] ?? 0) : 0);
}

function ownLookback(id: string, panel?: PanelId): number {
  const d = parseSignal(id);
  switch (d.kind) {
    case "mom":
      return d.skip + d.months - 1;
    case "rev":
      return d.far - 1;
    case "trend":
      return d.months - 1;
    case "input":
      return INPUT_LOOKBACK[d.key] ?? 0;
    case "slope":
      return 0;
    case "combo":
      return Math.max(0, ...comboComponents(panel).map((c) => ownLookback(c, panel)));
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
  out = gate(panel, out);
  opts?.cache?.set(id, out);
  return out;
}

/** Amendment A19: NaN wherever a member's "eligible" input is not 1 (members without the input are returned as they are). */
function gate(panel: Panel, scores: Float64Array[]): Float64Array[] {
  return scores.map((v, i) => {
    const e = panel.members[i].inputs[ELIGIBLE_INPUT];
    if (!e) return v;
    if (e.length !== v.length) throw new Error(`signals: panel ${panel.id} member ${panel.members[i].id} input "${ELIGIBLE_INPUT}" has ${e.length} months, the calendar ${v.length}`);
    const out = Float64Array.from(v);
    for (let t = 0; t < out.length; t++) if (e[t] !== 1) out[t] = NaN;
    return out;
  });
}

/** Several signals of one panel, sharing work (a combo reuses its components). */
export function computeSignals(panel: Panel, ids: readonly string[], opts?: { components?: readonly string[] }): Map<string, Float64Array[]> {
  const cache = new Map<string, Float64Array[]>();
  const out = new Map<string, Float64Array[]>();
  for (const id of ids) out.set(id, computeSignal(panel, id, { components: opts?.components, cache }));
  return out;
}
