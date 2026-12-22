import assert from "node:assert/strict";
import { test } from "node:test";
import { pairedDraw as v1PairedDraw } from "../../regime/evaluate.ts";
import type { Draw } from "../../regime/engine-types.ts";
import { drawMap } from "../../regime/placebo.ts";
import type { Panel } from "../types.ts";
import { placeboScorer, standardise } from "./forecast.ts";
import { familyReach, forwardDraws, IDENTITY_DRAW, pairedDraw, readableSpan, realityCheck, shiftOutcomes, type RealityTrial, type TrialScore } from "./reality-check.ts";
import { compounded, computeSignal, signalLookback, standardiseAcross } from "./signals.ts";

// Synthetic panels only. The scorer below is a compact stand-in for the lab's
// own (relative events, walk-forward linear probability map, a tilt book with
// costs), written here so the reality check is tested on its own.

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(r: () => number): () => number {
  return () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

const MONTHS = (n: number) => Array.from({ length: n }, (_, k) => `${1964 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`);

/**
 * N members, T months: a common factor plus idiosyncratic noise, monthly vol
 * about 4%. With planted > 0, each member's return at t also loads on its
 * cross-sectionally standardised 3-month excess return through t − 1.
 */
function synthPanel(seed: number, N: number, T: number, planted = 0): Panel {
  const g = gaussian(mulberry32(seed));
  const x = Array.from({ length: N }, () => new Float64Array(T));
  const past = new Float64Array(N);
  for (let t = 0; t < T; t++) {
    const f = 0.03 * g();
    let mean = 0;
    let sd = 0;
    if (planted && t >= 3) {
      for (let i = 0; i < N; i++) past[i] = compounded(x[i], t - 3, t - 1);
      for (let i = 0; i < N; i++) mean += past[i] / N;
      for (let i = 0; i < N; i++) sd += (past[i] - mean) ** 2 / (N - 1);
      sd = Math.sqrt(sd);
    }
    for (let i = 0; i < N; i++) {
      const tilt = planted && t >= 3 && sd > 0 ? planted * 0.03 * ((past[i] - mean) / sd) : 0;
      x[i][t] = f + 0.03 * g() + tilt;
    }
  }
  return { id: "P7", label: "synthetic", months: MONTHS(T), basis: "synthetic", sources: [], members: x.map((v, i) => ({ id: `m${i}`, label: `m${i}`, excess: v, inputs: {} })) };
}

/**
 * Relative event at horizon h, walk-forward linear map p = clim + b·z fitted
 * on events resolved by t (after minHistory resolved months), clipped to
 * [0.05, 0.95]; BSS against the expanding climatology; a tilt book w ∝ p − clim
 * (gross 1), next-month returns, costs per unit of one-way turnover.
 */
function scoreRelative(z: readonly Float64Array[], out: readonly Float64Array[], h: number, minHistory: number, costsBp: number): TrialScore {
  const N = out.length;
  const T = out[0].length;
  const y = Array.from({ length: N }, () => new Float64Array(T).fill(NaN));
  const R = new Float64Array(N);
  for (let t = 0; t + h < T; t++) {
    let n = 0;
    let m = 0;
    for (let i = 0; i < N; i++) {
      R[i] = compounded(out[i], t + 1, t + h);
      if (Number.isFinite(R[i])) {
        n++;
        m += R[i];
      }
    }
    if (n < 2) continue;
    m /= n;
    for (let i = 0; i < N; i++) if (Number.isFinite(R[i])) y[i][t] = R[i] > m ? 1 : 0;
  }
  let nY = 0;
  let sY = 0;
  let sZZ = 0;
  let sZY = 0;
  let sZ = 0;
  let resolved = 0;
  let brier = 0;
  let climB = 0;
  const wPrev = new Float64Array(N);
  const w = new Float64Array(N);
  const rets: number[] = [];
  for (let t = 0; t < T; t++) {
    const s = t - h;
    if (s >= 0) {
      let any = false;
      for (let i = 0; i < N; i++) {
        const yy = y[i][s];
        if (!Number.isFinite(yy)) continue;
        nY++;
        sY += yy;
        const zz = z[i][s];
        if (Number.isFinite(zz)) {
          any = true;
          sZZ += zz * zz;
          sZY += zz * yy;
          sZ += zz;
        }
      }
      if (any) resolved++;
    }
    if (resolved < minHistory || !(sZZ > 0) || !nY) continue;
    const c = sY / nY;
    const b = (sZY - c * sZ) / sZZ;
    let gross = 0;
    for (let i = 0; i < N; i++) {
      w[i] = 0;
      const zz = z[i][t];
      if (!Number.isFinite(zz)) continue;
      const p = Math.min(0.95, Math.max(0.05, c + b * zz));
      const yy = y[i][t];
      if (Number.isFinite(yy)) {
        brier += (p - yy) ** 2;
        climB += (c - yy) ** 2;
      }
      w[i] = p - c;
      gross += Math.abs(w[i]);
    }
    if (t + 1 >= T || !(gross > 0)) continue;
    let r = 0;
    let turn = 0;
    for (let i = 0; i < N; i++) {
      w[i] /= gross;
      const o = out[i][t + 1];
      if (Number.isFinite(o)) r += w[i] * o;
      turn += Math.abs(w[i] - wPrev[i]);
      wPrev[i] = w[i];
    }
    rets.push(r - (costsBp / 1e4) * turn);
  }
  const bss = climB > 0 ? 1 - brier / climB : NaN;
  if (rets.length < 2) return { bss, netSharpe: NaN };
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
  return { bss, netSharpe: sd > 0 ? (mean / sd) * Math.sqrt(12) : NaN };
}

function trial(panel: Panel, signal: string, h = 1, minHistory = 60): RealityTrial {
  const z = standardiseAcross(computeSignal(panel, signal)); // known at t: fixed under every draw
  return { id: `${signal}/h${h}`, reach: signalLookback(signal) + h, outcomes: outcomesOf(panel), rescore: (out) => scoreRelative(z, out, h, minHistory, 10) };
}

const OUTCOMES = new WeakMap<Panel, Float64Array[]>();
function outcomesOf(p: Panel): Float64Array[] {
  let o = OUTCOMES.get(p);
  if (!o) {
    o = p.members.map((m) => m.excess);
    OUTCOMES.set(p, o);
  }
  return o;
}

test("pairedDraw is lib/regime/evaluate.ts pairedDraw", () => {
  for (const [D, dG] of [[121, 121], [181, 81], [600, 541], [10, 3], [5, 9]]) {
    for (let k = 0; k < D; k++) assert.equal(pairedDraw(k, D, dG), v1PairedDraw(k, D, dG));
  }
});

test("shiftOutcomes applies one forward circular map to every member inside the window only", () => {
  const T = 200;
  const outcomes = Array.from({ length: 4 }, (_, i) => Float64Array.from({ length: T }, (_, t) => 1000 * i + t));
  const w: [number, number] = [20, 189];
  const L = w[1] - w[0] + 1;
  const draw: Draw = { direction: "forward", offset: 75 };
  const s = shiftOutcomes(outcomes, draw, w);
  for (let i = 0; i < 4; i++) {
    for (let t = 0; t < T; t++) {
      const want = t < w[0] || t > w[1] ? t : w[0] + ((t - w[0] + 75) % L);
      assert.equal(s[i][t], 1000 * i + want, `member ${i} t ${t}`);
    }
  }
  assert.equal(outcomes[2][30], 2030, "the input is not modified");
});

test("readableSpan skips the quarantined head and the missing tail", () => {
  const a = new Float64Array(50).fill(NaN);
  const b = new Float64Array(50).fill(NaN);
  a.fill(0.01, 12, 40);
  b.fill(0.02, 15, 45);
  assert.deepEqual(readableSpan([a, b]), [12, 44]);
  assert.throws(() => readableSpan([new Float64Array(3).fill(NaN)]), /no finite outcome/);
});

test("A3 draws: every forward offset 1 .. L − G − 1, G the family's largest reach", () => {
  assert.deepEqual(
    forwardDraws(10, 3).map((d) => [d.direction, d.offset]),
    [1, 2, 3, 4, 5, 6].map((k) => ["forward", k]),
  );
  assert.deepEqual(
    forwardDraws(30, 5, 4).map((d) => d.offset),
    [1, 5, 9, 13, 17, 21],
  );
  assert.equal(forwardDraws(3, 1).length, 1);
  assert.throws(() => forwardDraws(4, 3), /placebo window too short/);
  assert.throws(() => forwardDraws(100, 0), /bad reach/);
  assert.throws(() => forwardDraws(100, 3, 0), /bad stride/);
  assert.equal(familyReach([{ id: "a", reach: 4 }, { id: "b", reach: 62 }, { id: "c", reach: 13 }]), 62);
  assert.throws(() => familyReach([{ id: "a", reach: 1.5 }]), /bad reach/);
  // The reality check uses them, with the family's G, on every calendar.
  const T = 150;
  const o = [Float64Array.from({ length: T }, (_, t) => t)];
  const seen: number[] = [];
  const f = (id: string, reach: number): RealityTrial => ({ id, reach, outcomes: o, observed: { bss: 0, netSharpe: 0 }, rescore: (_o, d) => (id === "x" && seen.push(d.offset), { bss: 0, netSharpe: 0 }) });
  const rc = realityCheck([f("x", 5), f("y", 62)]);
  assert.equal(rc.G, 62);
  assert.equal(rc.draws, T - 62 - 1);
  assert.deepEqual(seen, Array.from({ length: T - 63 }, (_, j) => j + 1));
});

test("A3 draws never pair a score with an outcome month its own window reads", () => {
  // Outcome months are their own index; a trial with lookback ℓ, horizon h and gap g reads months t − ℓ .. t and
  // is scored on months t + 1 + g .. t + h + g. Under every draw, the shifted outcome months must stay outside t − ℓ .. t.
  const T = 240;
  const w: [number, number] = [20, 239];
  const o = [Float64Array.from({ length: T }, (_, t) => t)];
  const cases = [
    { lookback: 59, h: 3, gap: 0 }, // rev_12_60 at h = 3 (family A: G = 62)
    { lookback: 59, h: 3, gap: 1 }, // the same on an averaged panel (P6: 63)
    { lookback: 11, h: 3, gap: 0 }, // trend_12 (family B: 14)
    { lookback: 0, h: 1, gap: 0 }, // carry
  ];
  for (const c of cases) {
    const reach = c.lookback + c.h + c.gap;
    let checked = 0;
    let wrapped = 0;
    realityCheck([
      {
        id: "t",
        reach,
        outcomes: o,
        window: w,
        observed: { bss: 0, netSharpe: 0 },
        rescore: (out, d) => {
          if (d.offset === 0) return { bss: 0, netSharpe: 0 };
          for (let t = w[0]; t + c.h + c.gap <= w[1]; t++) {
            for (let k = 1 + c.gap; k <= c.h + c.gap; k++) {
              const m = out[0][t + k];
              assert.ok(m > t || m < t - c.lookback, `reach ${reach}, offset ${d.offset}: score at ${t} meets outcome month ${m}`);
              if (m < t) wrapped++;
              checked++;
            }
          }
          return { bss: 0, netSharpe: 0 };
        },
      },
    ]);
    assert.ok(checked > 0 && wrapped > 0, "the check reaches wrapped draws");
  }
  // One offset further (v1's last offsets) would meet it.
  const L = w[1] - w[0] + 1;
  const k = L - 62; // = L − G for G = 62
  const map = drawMap({ direction: "forward", offset: k }, w[0], w[1]);
  const t = w[1] - 3; // a late formation month whose outcome wraps
  const m = map[t + 3 - w[0]];
  assert.ok(m <= t && m >= t - 59, `offset L − G pairs the score at ${t} with month ${m} inside its window`);
});

test("p = (1 + #{draws with max ≥ observed best}) / (1 + draws), the max taken over the family's trials", () => {
  const T = 200;
  const outcomes = [new Float64Array(T).fill(0.01), new Float64Array(T).fill(0.02)];
  const draws = forwardDraws(T, 1);
  // Two trials whose draw scores are known functions of the offset; the max over them is what counts.
  const t1: RealityTrial = { id: "a", reach: 1, outcomes, observed: { bss: 0.05, netSharpe: 0.2 }, rescore: (_o, d) => ({ bss: d.offset / 1000, netSharpe: -1 }) };
  const t2: RealityTrial = { id: "b", reach: 1, outcomes, observed: { bss: 0.01, netSharpe: 0.5 }, rescore: (_o, d) => ({ bss: d.offset % 2 ? NaN : 0, netSharpe: d.offset / 200 }) };
  const rc = realityCheck([t1, t2]);
  assert.equal(rc.draws, draws.length);
  assert.equal(rc.familyTrials, 2);
  assert.deepEqual(rc.observed, { bss: 0.05, bssTrial: "a", netSharpe: 0.5, netSharpeTrial: "b" });
  const geB = draws.filter((d) => d.offset / 1000 >= 0.05).length;
  const geS = draws.filter((d) => Math.max(-1, d.offset / 200) >= 0.5).length;
  assert.equal(rc.p, (1 + geB) / (1 + draws.length));
  assert.equal(rc.pNetSharpe, (1 + geS) / (1 + draws.length));
  // A draw with no finite maximum leaves both counts.
  const t3: RealityTrial = { id: "c", reach: 1, outcomes, observed: { bss: 0.1, netSharpe: 0 }, rescore: (_o, d) => ({ bss: d.offset < 100 ? NaN : 0.2, netSharpe: NaN }) };
  const rc3 = realityCheck([t3]);
  const finite = draws.filter((d) => d.offset >= 100).length;
  assert.equal(rc3.finiteDraws.bss, finite);
  assert.equal(rc3.p, (1 + finite) / (1 + finite));
  assert.equal(rc3.finiteDraws.netSharpe, 0);
  assert.equal(rc3.pNetSharpe, 1, "no finite draw: p = 1");
  const rc4 = realityCheck([{ ...t3, observed: { bss: 0.1, netSharpe: NaN } }]);
  assert.ok(Number.isNaN(rc4.pNetSharpe), "no finite observed score: p is NaN");
  assert.equal(rc4.observed.netSharpeTrial, null);
});

test("A21: keepTrialDraws keeps each trial's observed score and its score on every draw, in input order, and changes nothing else", () => {
  const T = 200;
  const outcomes = [new Float64Array(T).fill(0.01), new Float64Array(T).fill(0.02)];
  const other = [new Float64Array(150).fill(0.01)];
  const draws = forwardDraws(T, 3);
  const t1: RealityTrial = { id: "a", reach: 3, outcomes, observed: { bss: 0.05, netSharpe: 0.2 }, rescore: (_o, d) => ({ bss: d.offset / 1000, netSharpe: -1 }) };
  const t2: RealityTrial = { id: "b", reach: 1, outcomes: other, rescore: (o, d) => ({ bss: d.offset % 2 ? NaN : o[0][0], netSharpe: Infinity }) };
  const t3: RealityTrial = { id: "c", reach: 2, outcomes, observed: { bss: -0.2, netSharpe: 0 }, rescore: (_o, d) => ({ bss: -d.offset / 500, netSharpe: d.offset / 100 }) };
  const plain = realityCheck([t1, t2, t3]);
  const kept = realityCheck([t1, t2, t3], { keepTrialDraws: true });
  assert.equal(plain.trialDraws, undefined);
  const { trialDraws, ...rest } = kept;
  assert.deepEqual(rest, plain);
  assert.deepEqual(trialDraws!.map((d) => d.id), ["a", "b", "c"]);
  assert.deepEqual(trialDraws![0].observed, { bss: 0.05, netSharpe: 0.2 });
  assert.deepEqual(trialDraws![1].observed, { bss: 0.01, netSharpe: Infinity }, "the default observed score: a rescore of the unshifted outcomes");
  assert.deepEqual(trialDraws![2].observed, { bss: -0.2, netSharpe: 0 });
  const D = kept.draws;
  assert.equal(D, draws.length);
  for (let k = 0; k < D; k++) {
    assert.equal(trialDraws![0].bss[k], draws[k].offset / 1000);
    assert.ok(Number.isNaN(trialDraws![1].netSharpe[k]), "non-finite scores are kept as NaN");
    // Trial c (reach 2, below the family's G 3) is shifted by the family's offsets on the same calendar.
    assert.equal(trialDraws![2].bss[k], -draws[k].offset / 500);
    assert.equal(trialDraws![2].netSharpe[k], draws[k].offset / 100);
    // The family maximum on each draw is the maximum of the kept finite scores.
    const finite = trialDraws!.map((d) => d.bss[k]).filter(Number.isFinite);
    assert.equal(kept.drawMax.bss[k], finite.length ? Math.max(...finite) : NaN);
  }
  // Trial b's calendar (150 months) pairs its draws proportionally: draw k uses its draw pairedDraw(k, D, its count).
  const dB = forwardDraws(150, 3);
  for (let k = 0; k < D; k++) {
    const own = dB[pairedDraw(k, D, dB.length)];
    assert.ok(own.offset % 2 ? Number.isNaN(trialDraws![1].bss[k]) : trialDraws![1].bss[k] === 0.01);
  }
});

test("observed scores default to a rescore of the unshifted outcomes; the caller's arrays are never touched", () => {
  const p = synthPanel(5, 5, 200);
  const before = outcomesOf(p).map((v) => Float64Array.from(v));
  const seen: Draw[] = [];
  const t: RealityTrial = {
    id: "x",
    reach: 4,
    outcomes: outcomesOf(p),
    rescore: (o, d) => {
      seen.push(d);
      (o[0] as Float64Array)[10] = 99; // a misbehaving rescore writes into its copy only
      return { bss: d.offset === 0 ? 1 : 0, netSharpe: 0 };
    },
  };
  const rc = realityCheck([t]);
  assert.deepEqual(seen[0], IDENTITY_DRAW);
  assert.equal(rc.observed.bss, 1);
  assert.equal(rc.p, 1 / (1 + rc.draws));
  assert.deepEqual(outcomesOf(p), before);
});

test("trials on one panel share a shifted copy; the same map reaches every member; panels of different lengths pair draws proportionally", () => {
  const mk = (T: number, lead: number) => Array.from({ length: 3 }, (_, i) => Float64Array.from({ length: T }, (_, t) => (t < lead ? NaN : 1000 * i + t)));
  const A = mk(260, 60); // window [60, 259], L = 200, 200 − 10 − 1 = 189 draws (G = 10)
  const B = mk(300, 0); // window [0, 299], L = 300, 289 draws
  const log: { trial: string; draw: Draw; sigma: number[] }[] = [];
  const rec = (id: string, outcomes: Float64Array[]): RealityTrial => ({
    id,
    reach: id === "A2" ? 10 : 3,
    outcomes,
    rescore: (o, draw) => {
      // decode σ(t) per member at a few t and check it is one map for all members
      const sigma: number[] = [];
      for (const t of [70, 150, 250]) {
        const s = o.map((v, i) => v[t] - 1000 * i);
        assert.ok(s.every((x) => x === s[0]), `${id}: members shifted by different maps at t ${t}`);
        sigma.push(s[0]);
      }
      log.push({ trial: id, draw, sigma });
      return { bss: 0, netSharpe: 0 };
    },
  });
  const rc = realityCheck([rec("A1", A), rec("A2", A), rec("B1", B)]);
  assert.deepEqual(
    rc.calendars.map((c) => [c.trials, c.window, c.L, c.draws]),
    [
      [["A1", "A2"], [60, 259], 200, 189],
      [["B1"], [0, 299], 300, 289],
    ],
  );
  assert.equal(rc.G, 10, "one G for the family, from its largest reach");
  assert.equal(rc.draws, 289);
  const drawsA = forwardDraws(200, 10);
  const drawsB = forwardDraws(300, 10);
  const obs = log.filter((e) => e.draw.offset === 0);
  assert.equal(obs.length, 3, "one observed rescore per trial");
  const placebo = log.filter((e) => e !== obs[0] && e !== obs[1] && e !== obs[2]);
  assert.equal(placebo.length, 3 * 289);
  for (let k = 0; k < 289; k++) {
    const [a1, a2, b1] = placebo.slice(3 * k, 3 * k + 3);
    const dA = drawsA[Math.floor((k * 189) / 289)];
    assert.deepEqual(a1.draw, dA);
    assert.deepEqual(a2.draw, dA);
    assert.deepEqual(b1.draw, drawsB[k]);
    assert.deepEqual(a1.sigma, [70, 150, 250].map((t) => 60 + ((t - 60 + dA.offset) % 200)));
    assert.deepEqual(b1.sigma, [70, 150, 250].map((t) => (t + drawsB[k].offset) % 300));
  }
  // every draw of the shorter calendar is used
  assert.equal(new Set(placebo.filter((e) => e.trial === "A1").map((e) => e.draw.offset)).size, 189);
});

test("rescore gets the draw's map with the shifted copy (identity for the observed score)", () => {
  const T = 220;
  const outcomes = Array.from({ length: 3 }, (_, i) => Float64Array.from({ length: T }, (_, t) => (t < 30 ? NaN : 1000 * i + t)));
  let calls = 0;
  realityCheck([
    {
      id: "m",
      reach: 7,
      outcomes,
      rescore: (o, draw, shift) => {
        calls++;
        assert.deepEqual([shift.w0, shift.w1], [30, T - 1]);
        assert.equal(shift.map.length, T - 30);
        if (draw.offset === 0) assert.ok(shift.map.every((s, j) => s === 30 + j));
        for (let j = 0; j < shift.map.length; j++) for (let i = 0; i < 3; i++) assert.equal(o[i][30 + j], outcomes[i][shift.map[j]]);
        return { bss: 0, netSharpe: 0 };
      },
    },
  ]);
  assert.equal(calls, 1 + forwardDraws(T - 30, 7).length);
});

test("drives forecast.ts's placebo scorer the same way through the shifted copy and through the map", () => {
  const p = synthPanel(42, 5, 260);
  const scores = computeSignal(p, "mom_0_6");
  const excess = outcomesOf(p);
  const spec = { event: "relative" as const, h: 3, minResolved: 60 };
  const viaCopy = placeboScorer(scores, excess, spec);
  const viaMap = placeboScorer(scores, excess, spec);
  const a = realityCheck([{ id: "copy", reach: 8, outcomes: excess, rescore: (o) => ({ bss: viaCopy.score(o).bss, netSharpe: NaN }) }]);
  const b = realityCheck([{ id: "map", reach: 8, outcomes: excess, rescore: (_o, _d, s) => ({ bss: viaMap.scoreMap(s.map, s.w0).bss, netSharpe: NaN }) }]);
  assert.equal(a.observed.bss, viaCopy.observed().bss);
  assert.deepEqual([...a.drawMax.bss], [...b.drawMax.bss]);
  assert.equal(a.p, b.p);
});

test("bad families are refused", () => {
  const o = [new Float64Array(64).fill(0.01)];
  const f = () => ({ bss: 0, netSharpe: 0 });
  assert.throws(() => realityCheck([]), /no trials/);
  assert.throws(() => realityCheck([{ id: "s", reach: 63, outcomes: o, rescore: f }]), /placebo window too short/);
  assert.equal(realityCheck([{ id: "s", reach: 62, outcomes: o, rescore: f }]).draws, 1);
  const long = [new Float64Array(200).fill(0.01)];
  assert.throws(() => realityCheck([{ id: "r", reach: 0, outcomes: long, rescore: f }]), /bad reach/);
  assert.throws(() => realityCheck([{ id: "a", reach: 1, outcomes: long, rescore: f }, { id: "a", reach: 1, outcomes: long, rescore: f }]), /distinct/);
  assert.throws(() => realityCheck([{ id: "w", reach: 1, outcomes: long, window: [10, 200], rescore: f }]), /outside its calendar/);
  assert.throws(() => realityCheck([{ id: "m", reach: 1, outcomes: [long[0], new Float64Array(199)], rescore: f }]), /different lengths/);
  // stride keeps offsets 1, 11, 21, ... ≤ L − G − 1 = 137.
  assert.equal(realityCheck([{ id: "s", reach: 62, outcomes: long, rescore: f }], { stride: 10 }).draws, Math.floor((200 - 62 - 2) / 10) + 1);
});

test("on pure-noise panels the reality-check p is close to uniform (rejection at 10% near 10%)", () => {
  const F = 200;
  const pB: number[] = [];
  const pS: number[] = [];
  for (let f = 0; f < F; f++) {
    const p = synthPanel(1000 + f, 6, 240);
    const rc = realityCheck([trial(p, "mom_0_3"), trial(p, "mom_0_12"), trial(p, "rev_12_60")]);
    assert.equal(rc.G, 60);
    assert.equal(rc.draws, 240 - 60 - 1);
    pB.push(rc.p);
    pS.push(rc.pNetSharpe);
  }
  const rate = (ps: number[], a: number) => ps.filter((x) => x <= a).length / ps.length;
  const mean = (ps: number[]) => ps.reduce((a, b) => a + b, 0) / ps.length;
  // Binomial standard error at 10% with 200 families: about 2.1 points.
  for (const [what, ps] of [["BSS", pB], ["net Sharpe", pS]] as const) {
    const r10 = rate(ps, 0.1);
    assert.ok(r10 >= 0.04 && r10 <= 0.17, `${what}: rejection at 10% = ${r10}`);
    assert.ok(rate(ps, 0.5) >= 0.38 && rate(ps, 0.5) <= 0.62, `${what}: share at or below 0.5 = ${rate(ps, 0.5)}`);
    assert.ok(Math.abs(mean(ps) - 0.5) <= 0.07, `${what}: mean p = ${mean(ps)}`);
  }
});

test("a planted signal is detected, alone and as the best of a family with noise trials", () => {
  let hits = 0;
  for (let f = 0; f < 5; f++) {
    const p = synthPanel(77 + f, 6, 240, 0.25);
    const rcAlone = realityCheck([trial(p, "mom_0_3")]);
    const rc = realityCheck([trial(p, "mom_0_3"), trial(p, "rev_12_60"), trial(p, "mom_1_12")]);
    assert.ok(rcAlone.observed.bss > 0, `family ${f}: planted BSS ${rcAlone.observed.bss}`);
    assert.equal(rc.observed.bssTrial, "mom_0_3/h1");
    if (rc.p <= 0.05 && rc.pNetSharpe <= 0.05) hits++;
  }
  assert.ok(hits >= 4, `planted signal detected in ${hits} of 5 families`);
});

test("A3 size: an exogenous AR(0.98) carry score is rejected at about the nominal 5% (v1's offsets 60 .. L − 60 reject far more often)", () => {
  // Null: returns are a common factor plus noise, independent of a persistent carry score (each member's own AR(0.98)
  // plus a shared AR(0.98) component, as a short-rate differential would be). Family: carry at h = 1 and h = 3, relative
  // events, the lab's own walk-forward map and placebo fast path (BSS; the net-Sharpe path is the same draws).
  const R = 250;
  const N = 6;
  const T = 300;
  const PHI = 0.98;
  const k = Math.sqrt(1 - PHI * PHI);
  const pNew: number[] = [];
  const pOld: number[] = [];
  for (let r = 0; r < R; r++) {
    const g = gaussian(mulberry32(90_001 + 7919 * r));
    const x = Array.from({ length: N }, () => new Float64Array(T));
    const carry = Array.from({ length: N }, () => new Float64Array(T));
    const own = Float64Array.from({ length: N }, () => g());
    let common = g();
    for (let t = 0; t < T; t++) {
      const f = 0.03 * g();
      common = PHI * common + k * g();
      for (let i = 0; i < N; i++) {
        x[i][t] = f + 0.03 * g();
        own[i] = PHI * own[i] + k * g();
        carry[i][t] = own[i] + 0.7 * common;
      }
    }
    const z = standardise(carry);
    const trials: RealityTrial[] = [1, 3].map((h) => {
      const scorer = placeboScorer(z, x, { event: "relative", h, zGiven: true });
      return { id: `carry/h${h}`, reach: signalLookback("carry") + h, outcomes: x, rescore: (_o, _d, s) => ({ bss: scorer.scoreMap(s.map, s.w0).bss, netSharpe: NaN }) };
    });
    const rc = realityCheck(trials);
    assert.equal(rc.G, 3);
    assert.equal(rc.draws, T - 3 - 1);
    pNew.push(rc.p);
    // v1's offsets [60, L − 60] are a subset of these draws (draw j has offset j + 1): their p, for contrast.
    let ge = 0;
    let n = 0;
    for (let j = 0; j < rc.drawMax.bss.length; j++) {
      const off = j + 1;
      const v = rc.drawMax.bss[j];
      if (off < 60 || off > T - 60 || !Number.isFinite(v)) continue;
      n++;
      if (v >= rc.observed.bss) ge++;
    }
    pOld.push((1 + ge) / (1 + n));
  }
  const rate = (ps: number[], a: number) => ps.filter((p) => p <= a).length / ps.length;
  // Binomial standard error of a 5% rejection rate over R datasets: √(0.05·0.95/R) ≈ 1.4 points; allow 2.5 of them.
  const se = Math.sqrt((0.05 * 0.95) / R);
  const r05 = rate(pNew, 0.05);
  assert.ok(Math.abs(r05 - 0.05) <= 2.5 * se, `A3 draws: rejection at 5% = ${r05} (nominal 0.05 ± ${(2.5 * se).toFixed(3)})`);
  const r10 = rate(pNew, 0.1);
  assert.ok(Math.abs(r10 - 0.1) <= 2.5 * Math.sqrt((0.1 * 0.9) / R), `A3 draws: rejection at 10% = ${r10}`);
  // The test has teeth: on the same datasets v1's offsets are oversized beyond the tolerance.
  assert.ok(rate(pOld, 0.05) > 0.05 + 2.5 * se, `v1 offsets: rejection at 5% = ${rate(pOld, 0.05)}`);
});
