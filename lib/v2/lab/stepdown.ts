// The studentised step-down reality check of amendment A21
// (research/v2/PROTOCOL.md section 10). Pure; no I/O.
//
// Made after seeing the second exploration run's results, and labelled so
// wherever it is reported. It is computed beside section 4's reality check,
// never in its place, on the same draws: realityCheck(..., { keepTrialDraws })
// gives each trial's observed score x_i and its score x_i^k on every draw k.
//
// Studentisation. For trial i, m_i and s_i are the mean and the standard
// deviation (n − 1) of its observed score and its finite draw scores together.
// Its statistic is
//
//   t_i = (x_i − m_i) / s_i,   and on draw k   t_i^k = (x_i^k − m_i) / s_i,
//
// so every trial is measured in units of its own placebo spread, and a trial
// whose placebo scores spread widely no longer sets the bar for the others.
// The observed score counts in m_i and s_i like one more draw, so the
// standardisation is symmetric in the observed score and the draws. (Without
// a finite observed score, m_i and s_i come from the draws alone. On a calendar
// with fewer draws than the family, some offsets appear twice among the paired
// draws, so the symmetry is approximate there.)
//
// Step-down (the max-T adjusted p of Westfall and Young 1993; the step-down
// of Romano and Wolf 2005). Order the tested trials by t, largest first (ties
// by id). For the j-th, with R_j the trials ranked j or below (and every
// not-tested trial), count only the draws on which every trial of R_j is
// finite:
//
//   p_j = (1 + #{k : max_{i ∈ R_j} t_i^k ≥ t_(j)}) / (1 + #{those draws}),
//
// and its adjusted p is max(p_1, ..., p_j). The first trial's adjusted p is
// the single-step studentised family p.
//
// What the nominal level means here, and what it does not. If the observed
// alignment were exchangeable with the draws, an adjusted p ≤ α would control
// the family-wise error rate at α. It is not, and the error can go either way.
// With persistent scores the circular-shift draws are few in effect and the
// observed alignment sits at one end of the arc of allowed offsets (A3), so the
// observed studentised score has heavier tails than a draw's: in the A21
// review's stylised nulls (AR(0.98) scores for 60 trials, a mix of AR 0.5 to
// 0.98 for 110) the step-down rejected 0.14 to 0.26 at a nominal 0.10, against
// 0.09 to 0.13 for section 4's test. On family A's real shapes the opposite
// holds on about half the panels: draws far from the observed alignment can
// score fewer forecasts (staggered membership, the A19 gate), so they spread
// more and the observed t is compressed. So A21 applies the step-down at a critical level
// calibrated on null panels (scripts/v2/stepdown-calibrate.ts, amendment A23),
// not at its nominal level.
// Dependence: draw k shifts every calendar by its own paired offset
// (reality-check.ts pairedDraw), so the draws keep the trials' joint
// dependence only among calendars with the same window and draw count;
// dependence through shared months across other calendars is lost, which is
// conservative when that dependence is positive.
//
// A trial whose observed score is not finite is not tested, but its draws stay
// in every maximum (it was part of the search). A trial with fewer than
// MIN_FINITE_DRAWS finite draw scores, or none that differ, cannot be
// studentised: it is left out of the maxima and reported as left out.

/** Fewest finite draw scores a trial needs to be studentised (amendment A21). */
export const MIN_FINITE_DRAWS = 30;

export type StepDownInput = {
  id: string;
  /** The trial's observed score (BSS or net Sharpe). */
  observed: number;
  /** Its score on each draw, all inputs the same length (NaN where not finite). */
  draws: Float64Array;
};

export type StepDownStatus = "tested" | "not tested: observed score not finite" | "left out: fewer finite draws than the minimum" | "left out: draw scores do not vary";

export type StepDownEntry = {
  id: string;
  status: StepDownStatus;
  observed: number | null;
  /** Mean and sd of the observed score (when finite) and the finite draw scores; null when the trial is left out. */
  mean: number | null;
  sd: number | null;
  finiteDraws: number;
  /** Studentised statistic t_i; null unless tested. */
  t: number | null;
  /** Rank by t among tested trials (1 = largest); null unless tested. */
  rank: number | null;
  /** p_j before the running maximum, and the adjusted p; null unless tested. */
  pStep: number | null;
  pAdjusted: number | null;
  /** The draws p_j counted: those on which every trial in its maximum is finite; null unless tested. */
  drawsCounted: number | null;
};

export type StepDownResult = {
  /** The first-ranked trial's adjusted p: the single-step studentised family p (null when no trial is tested). */
  familyP: number | null;
  draws: number;
  tested: number;
  /** Entries in the order the trials were given. */
  entries: StepDownEntry[];
};

const fin = (x: number) => Number.isFinite(x);

/** The studentised step-down over one family's trials (see the header). */
export function studentisedStepDown(trials: readonly StepDownInput[], opts?: { minFiniteDraws?: number }): StepDownResult {
  const minFinite = opts?.minFiniteDraws ?? MIN_FINITE_DRAWS;
  if (!Number.isInteger(minFinite) || minFinite < 2) throw new Error(`step-down: bad minimum of finite draws ${minFinite}`);
  if (!trials.length) throw new Error("step-down: no trials");
  const D = trials[0].draws.length;
  if (trials.some((t) => t.draws.length !== D)) throw new Error("step-down: every trial needs a score on every draw");
  if (new Set(trials.map((t) => t.id)).size !== trials.length) throw new Error("step-down: trial ids must be distinct");

  const entries: StepDownEntry[] = [];
  // Standardised draws of every trial in the maxima (tested or not tested), by entry index.
  const z: (Float64Array | null)[] = [];
  for (const tr of trials) {
    let n = 0;
    let sum = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < D; k++) if (fin(tr.draws[k])) {
      n++;
      sum += tr.draws[k];
      if (tr.draws[k] < lo) lo = tr.draws[k];
      if (tr.draws[k] > hi) hi = tr.draws[k];
    }
    const base = { id: tr.id, observed: fin(tr.observed) ? tr.observed : null, finiteDraws: n, t: null, rank: null, pStep: null, pAdjusted: null, drawsCounted: null };
    // The observed score counts in the mean and sd like one more draw (see the header).
    const withObs = fin(tr.observed);
    const nAll = n + (withObs ? 1 : 0);
    if (withObs) sum += tr.observed;
    if (n < minFinite) {
      entries.push({ ...base, status: "left out: fewer finite draws than the minimum", mean: null, sd: null });
      z.push(null);
      continue;
    }
    const mean = sum / nAll;
    let ss = withObs ? (tr.observed - mean) ** 2 : 0;
    for (let k = 0; k < D; k++) if (fin(tr.draws[k])) ss += (tr.draws[k] - mean) ** 2;
    const sd = Math.sqrt(ss / (nAll - 1));
    if (!(hi > lo) || !(sd > 0) || !fin(sd)) {
      entries.push({ ...base, status: "left out: draw scores do not vary", mean: null, sd: null });
      z.push(null);
      continue;
    }
    const zi = new Float64Array(D);
    for (let k = 0; k < D; k++) zi[k] = fin(tr.draws[k]) ? (tr.draws[k] - mean) / sd : NaN;
    z.push(zi);
    const t = fin(tr.observed) ? (tr.observed - mean) / sd : null;
    entries.push({ ...base, status: t === null ? "not tested: observed score not finite" : "tested", mean, sd, t });
  }

  // Tested trials, largest t first (ties by id); the not-tested ones stay in every maximum.
  const order = entries.map((e, i) => i).filter((i) => entries[i].status === "tested");
  order.sort((a, b) => entries[b].t! - entries[a].t! || (entries[a].id < entries[b].id ? -1 : entries[a].id > entries[b].id ? 1 : 0));
  const cur = new Float64Array(D).fill(-Infinity);
  const incomplete = new Uint8Array(D);
  const absorb = (zi: Float64Array) => {
    for (let k = 0; k < D; k++) {
      if (!fin(zi[k])) incomplete[k] = 1;
      else if (zi[k] > cur[k]) cur[k] = zi[k];
    }
  };
  entries.forEach((e, i) => {
    if (e.status === "not tested: observed score not finite") absorb(z[i]!);
  });
  // From the last-ranked trial up: cur[k] is the maximum over the trials ranked j or below, and
  // incomplete[k] marks a draw on which one of them is not finite (left out of p_j).
  const pStep = new Array<number>(order.length);
  const counted = new Array<number>(order.length);
  for (let j = order.length - 1; j >= 0; j--) {
    const i = order[j];
    absorb(z[i]!);
    const t = entries[i].t!;
    let d = 0;
    let ge = 0;
    for (let k = 0; k < D; k++) {
      if (incomplete[k] || !fin(cur[k])) continue;
      d++;
      if (cur[k] >= t) ge++;
    }
    pStep[j] = (1 + ge) / (1 + d);
    counted[j] = d;
  }
  let running = 0;
  order.forEach((i, j) => {
    running = Math.max(running, pStep[j]);
    entries[i].rank = j + 1;
    entries[i].pStep = pStep[j];
    entries[i].pAdjusted = running;
    entries[i].drawsCounted = counted[j];
  });
  return { familyP: order.length ? entries[order[0]].pAdjusted : null, draws: D, tested: order.length, entries };
}
