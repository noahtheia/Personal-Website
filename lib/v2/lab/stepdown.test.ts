// Tests of the studentised step-down of amendment A21 (lib/v2/lab/stepdown.ts):
// a hand-computed case, the running maximum, invariance to each trial's own
// location and scale, the handling of non-finite and degenerate trials, the
// family-wise error rate under the null on synthetic draws, and the case that
// motivated A21 (a noisy trial setting the bar for a quiet one with skill).

import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_FINITE_DRAWS, studentisedStepDown, type StepDownEntry, type StepDownInput } from "./stepdown.ts";

const F = (xs: number[]) => Float64Array.from(xs);

/** Deterministic normal draws (mulberry32 + Box–Muller). */
function normals(seed: number): () => number {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

test("a hand-computed case: studentised statistics, step-down p values and their running maximum", () => {
  // Trial a: draws mean 0, sd 1 (values -1, 0, 1 repeated); b: mean 10, sd 2.
  // Trial a: draws (-1, 0, 1) twice, observed 0 (mean 0 over all 7 values, sum of squares 4, sd √(4/6)).
  // Trial b: 10 + 2 × a's draws, observed 12.
  const base = [-1, 0, 1, -1, 0, 1];
  const sd = Math.sqrt(4 / 6);
  const r = studentisedStepDown([{ id: "a", observed: 0, draws: F(base) }, { id: "b", observed: 12, draws: F(base.map((x) => 10 + 2 * x)) }], { minFiniteDraws: 2 });
  const [ea, eb] = r.entries;
  assert.equal(ea.mean, 0);
  assert.ok(Math.abs(ea.sd! - sd) < 1e-12);
  assert.equal(ea.t, 0);
  // b: mean (60 + 12)/7, sd from its 7 values; computed directly.
  const bAll = [...base.map((x) => 10 + 2 * x), 12];
  const mb = bAll.reduce((x, y) => x + y) / 7;
  const sb = Math.sqrt(bAll.reduce((x, y) => x + (y - mb) ** 2, 0) / 6);
  assert.ok(Math.abs(eb.mean! - mb) < 1e-12 && Math.abs(eb.sd! - sb) < 1e-12);
  const tb = (12 - mb) / sb;
  assert.ok(Math.abs(eb.t! - tb) < 1e-12);
  // b ranks first. On each draw the maximum over {a, b} of the standardised draws is
  // max((x − 0)/sd, (10 + 2x − mb)/sb) for x = -1, 0, 1; count the draws reaching tb.
  const both = base.map((x) => Math.max(x / sd, (10 + 2 * x - mb) / sb));
  const p1 = (1 + both.filter((v) => v >= tb).length) / 7;
  assert.equal(eb.rank, 1);
  assert.equal(eb.pStep, p1);
  // a, ranked second: the maximum over {a} alone, against t = 0 (draws 0 and 1 reach it: 4 of 6).
  assert.equal(ea.rank, 2);
  assert.equal(ea.pStep, 5 / 7);
  assert.equal(ea.pAdjusted, Math.max(p1, 5 / 7));
  assert.equal(r.familyP, p1);
  assert.equal(r.tested, 2);
});

test("the adjusted p never falls down the ranking, and the first one is the single-step studentised max-T p", () => {
  const n = normals(7);
  const D = 200;
  const trials: StepDownInput[] = Array.from({ length: 12 }, (_, i) => {
    const s = 0.5 + i;
    const draws = F(Array.from({ length: D }, () => s * n()));
    return { id: `t${i}`, observed: s * (i % 3 === 0 ? 2.5 : n()), draws };
  });
  const r = studentisedStepDown(trials);
  const ranked = r.entries.filter((e) => e.rank !== null).sort((x, y) => x.rank! - y.rank!);
  for (let j = 1; j < ranked.length; j++) assert.ok(ranked[j].pAdjusted! >= ranked[j - 1].pAdjusted!);
  for (const e of ranked) assert.ok(e.pAdjusted! >= e.pStep!);
  // Single step: max over all trials of the standardised draws against the largest t.
  const z = trials.map((tr, i) => Array.from(tr.draws, (x) => (x - r.entries[i].mean!) / r.entries[i].sd!));
  // The mean and sd count the observed score like one more draw.
  const all0 = [...trials[0].draws, trials[0].observed];
  assert.ok(Math.abs(r.entries[0].mean! - all0.reduce((x, y) => x + y) / all0.length) < 1e-12);
  const tMax = ranked[0].t!;
  let ge = 0;
  for (let k = 0; k < D; k++) if (Math.max(...z.map((zi) => zi[k])) >= tMax) ge++;
  assert.equal(r.familyP, (1 + ge) / (1 + D));
});

test("each trial is measured in its own units: shifting and scaling a trial's observed score and draws together changes nothing", () => {
  const n = normals(11);
  const D = 150;
  const mk = (seed: number) => F(Array.from({ length: D }, () => n() + seed * 0));
  const base: StepDownInput[] = [0, 1, 2, 3].map((i) => ({ id: `x${i}`, observed: [2.4, 0.3, 1.9, -0.5][i], draws: mk(i) }));
  const r0 = studentisedStepDown(base);
  const moved = base.map((t, i) => ({ id: t.id, observed: 5 * i - 3 + (i + 1) * 7 * t.observed, draws: F(Array.from(t.draws, (x) => 5 * i - 3 + (i + 1) * 7 * x)) }));
  const r1 = studentisedStepDown(moved);
  r0.entries.forEach((e, i) => {
    assert.ok(Math.abs(e.t! - r1.entries[i].t!) < 1e-9);
    assert.equal(e.rank, r1.entries[i].rank);
    assert.equal(e.pAdjusted, r1.entries[i].pAdjusted);
  });
});

test("non-finite and degenerate trials: a trial with no finite observed score stays in every maximum; too few draws or no spread leaves a trial out", () => {
  const n = normals(3);
  const D = 100;
  const draws = () => F(Array.from({ length: D }, () => n()));
  const quiet = { id: "q", observed: 1.5, draws: draws() };
  const without = studentisedStepDown([quiet]);
  // A trial with a NaN observed score whose standardised draws are often large (heavy-tailed) raises the bar for q.
  const loud = { id: "loud", observed: NaN, draws: F(Array.from({ length: D }, (_, k) => (k % 10 === 0 ? 30 : n()))) };
  const withNaN = studentisedStepDown([quiet, loud]);
  assert.equal(withNaN.entries[1].status, "not tested: observed score not finite");
  assert.equal(withNaN.entries[1].pAdjusted, null);
  assert.equal(withNaN.tested, 1);
  assert.ok(withNaN.entries[0].pAdjusted! > without.entries[0].pAdjusted!, "the untested trial's draws count in the maximum");
  // Fewer finite draws than the minimum, or none that differ: left out, with the reason.
  const sparse = { id: "s", observed: 9, draws: F(Array.from({ length: D }, (_, k) => (k < MIN_FINITE_DRAWS - 1 ? n() : NaN))) };
  const flat = { id: "f", observed: 9, draws: F(Array.from({ length: D }, () => 0.25)) };
  const r = studentisedStepDown([quiet, sparse, flat]);
  assert.equal(r.entries[1].status, "left out: fewer finite draws than the minimum");
  assert.equal(r.entries[1].finiteDraws, MIN_FINITE_DRAWS - 1);
  assert.equal(r.entries[2].status, "left out: draw scores do not vary");
  assert.deepEqual(r.entries[0].pAdjusted, without.entries[0].pAdjusted, "left-out trials do not enter the maxima");
  // A draw on which no trial in the maximum is finite counts in neither the numerator nor the denominator.
  const holes = { id: "h", observed: 1.5, draws: F(Array.from(quiet.draws, (x, k) => (k < 40 ? NaN : x))) };
  // Without a finite observed score the mean and sd come from the draws alone.
  const drawsOnly = studentisedStepDown([{ id: "u", observed: NaN, draws: quiet.draws }]).entries[0];
  assert.ok(Math.abs(drawsOnly.mean! - quiet.draws.reduce((x, y) => x + y) / D) < 1e-12);
  const rh = studentisedStepDown([holes]);
  let ge = 0;
  const e = rh.entries[0];
  for (let k = 40; k < D; k++) if ((holes.draws[k] - e.mean!) / e.sd! >= e.t!) ge++;
  assert.equal(rh.familyP, (1 + ge) / (1 + D - 40));
  // Complete cases, step by step (A23): p_j leaves out every draw on which a trial ranked j or below, or a
  // not-tested trial, is not finite; a higher-ranked trial's missing draws stay in p_j.
  {
    const D2 = 300;
    const g = normals(17);
    const S = new Set([3, 7, 11, 50, 51, 52, 99, 120, 200, 201]);
    const U = new Set([7, 8, 9, 250]);
    const top = { id: "t1", observed: 3.2, draws: F(Array.from({ length: D2 }, (_, k) => (S.has(k) ? NaN : g()))) };
    const second = { id: "t2", observed: 2.0, draws: F(Array.from({ length: D2 }, () => g())) };
    const nt = { id: "nt", observed: NaN, draws: F(Array.from({ length: D2 }, (_, k) => (U.has(k) ? NaN : 0.5 * g()))) };
    const r2 = studentisedStepDown([top, second, nt]);
    const e1 = r2.entries.find((e) => e.rank === 1)!;
    const e2 = r2.entries.find((e) => e.rank === 2)!;
    const ntE = r2.entries.find((e) => e.id === "nt")!;
    assert.equal(e1.id, "t1");
    assert.equal(ntE.status, "not tested: observed score not finite");
    const union = new Set([...S, ...U]);
    assert.equal(e2.drawsCounted, D2 - U.size, "p_2: only the not-tested trial's missing draws are left out");
    assert.equal(e1.drawsCounted, D2 - union.size, "p_1: the draws missing for any trial in its maximum are left out");
    const z = (x: StepDownInput, e: StepDownEntry, k: number) => (x.draws[k] - e.mean!) / e.sd!;
    let ge1 = 0;
    let geOld = 0;
    for (let k = 0; k < D2; k++) {
      const finite = [z(top, e1, k), z(second, e2, k), z(nt, ntE, k)].filter(Number.isFinite);
      if (!union.has(k) && Math.max(...finite) >= e1.t!) ge1++;
      if (Math.max(...finite) >= e1.t!) geOld++;
    }
    assert.equal(e1.pStep, (1 + ge1) / (1 + D2 - union.size));
    let ge2 = 0;
    for (let k = 0; k < D2; k++) if (!U.has(k) && Math.max(z(second, e2, k), z(nt, ntE, k)) >= e2.t!) ge2++;
    assert.equal(e2.pStep, (1 + ge2) / (1 + D2 - U.size));
    // The rule before A23 counted every draw on which any trial was finite, which gave a smaller p here.
    assert.ok((1 + geOld) / (1 + D2) < e1.pStep!, `old ${(1 + geOld) / (1 + D2)} vs ${e1.pStep}`);
  }
  assert.throws(() => studentisedStepDown([]), /no trials/);
  assert.throws(() => studentisedStepDown([quiet, { ...quiet }]), /distinct/);
  assert.throws(() => studentisedStepDown([quiet, { id: "z", observed: 0, draws: F([1, 2]) }]), /every draw/);
});

test("under the null the step-down rejects any trial at about the nominal rate (family-wise), with trials of very different spread", () => {
  // Each replication: 20 trials whose observed score is one more draw from the trial's own null
  // (sd from 0.2 to 20, heavy-tailed for half of them), with correlated draws across trials.
  const n = normals(20261222);
  const reps = 400;
  const D = 199;
  const m = 20;
  let anyRejected = 0;
  for (let r = 0; r < reps; r++) {
    const common = Array.from({ length: D + 1 }, () => n());
    const trials: StepDownInput[] = Array.from({ length: m }, (_, i) => {
      const scale = 0.2 * 100 ** (i / (m - 1));
      const heavy = i % 2 === 1;
      const one = (k: number) => {
        const e = 0.6 * common[k] + 0.8 * n();
        return scale * (heavy ? e / Math.sqrt(Math.max(0.05, n() ** 2 + n() ** 2 + n() ** 2) / 3) : e);
      };
      const all = Array.from({ length: D + 1 }, (_, k) => one(k));
      return { id: `n${i}`, observed: all[D], draws: F(all.slice(0, D)) };
    });
    const res = studentisedStepDown(trials);
    if (res.entries.some((e) => e.pAdjusted !== null && e.pAdjusted <= 0.1)) anyRejected++;
  }
  const rate = anyRejected / reps;
  assert.ok(rate > 0.05 && rate < 0.15, `family-wise rejection rate ${rate} under the null`);
});

test("why A21: a noisy trial sets the bar for the unstudentised maximum; studentised, a quiet trial with skill is found", () => {
  const n = normals(5);
  const D = 500;
  // Quiet trial: null sd 0.002, observed 4 sds above its null mean. Noisy trials: null sd 0.05, observed at their null.
  const quiet = { id: "quiet", observed: 0.008, draws: F(Array.from({ length: D }, () => 0.002 * n())) };
  const noisy = Array.from({ length: 5 }, (_, i) => ({ id: `noisy${i}`, observed: 0, draws: F(Array.from({ length: D }, () => 0.05 * n())) }));
  const all = [quiet, ...noisy];
  // Unstudentised (section 4): the share of draws whose raw maximum reaches the observed best (0.008).
  let ge = 0;
  for (let k = 0; k < D; k++) if (Math.max(...all.map((t) => t.draws[k])) >= 0.008) ge++;
  const rawP = (1 + ge) / (1 + D);
  assert.ok(rawP > 0.5, `unstudentised p ${rawP}`);
  const r = studentisedStepDown(all);
  assert.equal(r.entries[0].rank, 1);
  assert.ok(r.entries[0].pAdjusted! <= 0.01, `studentised step-down p ${r.entries[0].pAdjusted}`);
  for (const e of r.entries.slice(1)) assert.ok(e.pAdjusted! > 0.1);
});
