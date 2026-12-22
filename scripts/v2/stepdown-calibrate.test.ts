// Tests of the A21 null-size calibration (scripts/v2/stepdown-calibrate.ts):
// the null panels keep every shape and input and replace only returns; the
// GARCH-t paths have unit variance and fat tails; the loading recovers a known
// correlation; the critical level is the largest level whose rejection count
// stays within the nominal share; a replicate runs end to end. Synthetic
// panels only; nothing here reads the cache.

import assert from "node:assert/strict";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { explorePanel, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Panel, PanelId } from "../../lib/v2/types.ts";
import { rng, trialSpec, type GridTrial } from "./explore.ts";
import { CALIBRATION, calibratedLevel, calibrationRecord, checkReplicateShape, garchPath, normals, nullPanel, panelLoading, panelSummary, replicate, stream, type Replicate } from "./stepdown-calibrate.ts";
import { calibrationProblems, conditionalSize, finiteFourthMoment, latestFamilyLine } from "./a21.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";

function rawPanel(id: PanelId, ids: string[], start: string, T: number, seed: number, rho = 0): Panel {
  const months = monthRange(start, monthRange(start, "2200-01")[T - 1]);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const f = Float64Array.from(months, () => normal());
  return {
    id,
    label: `synthetic ${id}`,
    months,
    basis: "synthetic",
    sources: [],
    members: ids.map((m, i) => ({
      id: m,
      label: m,
      excess: Float64Array.from(months, (_, t) => (i === 0 && t % 17 === 0 ? NaN : 0.03 * (i + 1) * (Math.sqrt(rho) * f[t] + Math.sqrt(1 - rho) * normal()))),
      inputs: { carry: Float64Array.from(months, (_, t) => Math.sin(t / 40 + i)) },
    })),
  };
}

test("garchPath: unit variance on average, fat tails, volatility clustering, deterministic in its normal stream", () => {
  const u = rng(7);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const x = garchPath(200_000, normal);
  let s2 = 0;
  let s4 = 0;
  for (const v of x) {
    s2 += v * v;
    s4 += v ** 4;
  }
  const v = s2 / x.length;
  assert.ok(Math.abs(v - 1) < 0.08, `variance ${v}`);
  assert.ok(s4 / x.length / (v * v) > 4, "kurtosis above the normal's 3");
  let c = 0;
  for (let t = 1; t < x.length; t++) c += (x[t] ** 2 - v) * (x[t - 1] ** 2 - v);
  assert.ok(c > 0, "squared returns are autocorrelated");
  const u1 = rng(3);
  const u2 = rng(3);
  const n1 = () => Math.sqrt(-2 * Math.log(1 - u1())) * Math.cos(2 * Math.PI * u1());
  const n2 = () => Math.sqrt(-2 * Math.log(1 - u2())) * Math.cos(2 * Math.PI * u2());
  assert.deepEqual(garchPath(50, n1), garchPath(50, n2));
});

test("panelLoading recovers the members' mean pairwise correlation and clips it", () => {
  const p = explorePanel(rawPanel("P7", ["a", "b", "c", "d"], "1965-01", 2000, 1, 0.4));
  const l = panelLoading(p);
  assert.equal(l.pairs, 6);
  assert.ok(Math.abs(l.meanCorrelation - 0.4) < 0.06, `${l.meanCorrelation}`);
  assert.ok(Math.abs(l.b - Math.sqrt(l.meanCorrelation)) < 1e-12);
  const neg = explorePanel(rawPanel("P7", ["a", "b"], "1965-01", 600, 2));
  neg.members[1] = { ...neg.members[1], excess: Float64Array.from(neg.members[0].excess, (v) => -v) };
  assert.equal(panelLoading(neg).b, 0, "a negative mean correlation clips to 0");
  assert.equal(panelLoading(neg, 10_000).pairs, 0, "pairs with too few common months are skipped");
});

test("nullPanel keeps the calendar, members, inputs and missing months, replaces the returns, and is deterministic in (panel, seed)", () => {
  const p = explorePanel(rawPanel("P7", ["a", "b", "c"], "1965-01", 400, 4, 0.3));
  assert.equal(p.members.length, 3, "P7 has no member holdout");
  const n = nullPanel(p, 5);
  assert.equal(n.mode, "explore");
  assert.deepEqual(n.months, p.months);
  assert.equal(n.explorationFrom, p.explorationFrom);
  assert.deepEqual(n.members.map((m) => m.id), p.members.map((m) => m.id));
  for (let i = 0; i < p.members.length; i++) {
    assert.deepEqual(n.members[i].inputs, p.members[i].inputs, "inputs are the real ones");
    const a = p.members[i].excess;
    const b = n.members[i].excess;
    for (let t = 0; t < a.length; t++) assert.equal(Number.isFinite(b[t]), Number.isFinite(a[t]), "same readable months");
    assert.notDeepEqual(b, a);
  }
  assert.deepEqual(nullPanel(p, 5).members[0].excess, n.members[0].excess);
  for (const m of n.members) for (const v of m.excess) if (Number.isFinite(v)) assert.ok(v > -1, "log returns keep every simple return above -100%");
  assert.notDeepEqual(nullPanel(p, 6).members[0].excess, n.members[0].excess);
  // Each member keeps roughly its own scale.
  const sd = (v: Float64Array) => {
    const f = [...v].filter(Number.isFinite);
    const m = f.reduce((s, x) => s + x, 0) / f.length;
    return Math.sqrt(f.reduce((s, x) => s + (x - m) ** 2, 0) / (f.length - 1));
  };
  const ratio = sd(n.members[2].excess) / sd(n.members[0].excess);
  assert.ok(ratio > 1.8 && ratio < 4.5, `scale ratio ${ratio} (real 3)`);
});

test("calibratedLevel: the smaller of 0.10 and the k-th smallest replicate p, k = floor(0.10 (R + 1)), past ties; an exact Monte Carlo level", () => {
  // 10 replicates: k = 1. The smallest p is the level.
  assert.deepEqual(calibratedLevel([0.001, 0.002, 0.004, 0.02, 0.05, 0.08, 0.2, 0.5, 0.7, null]), { level: 0.001, k: 1, rejectingAtNominal: 6, rejectingAtLevel: 1 });
  // A correctly sized test keeps the nominal level (k = 10 of 100; the 10th smallest is 0.10).
  const flat = Array.from({ length: 100 }, (_, i) => (i + 1) / 100);
  assert.equal(calibratedLevel(flat).level, 0.1);
  // Exactly k at or below 0.10 with the k-th below it: the k-th, not 0.10 (no (k + 1)/(R + 1) case).
  const exact = [...Array.from({ length: 10 }, (_, i) => (i + 1) / 200), ...Array.from({ length: 90 }, () => 0.5)];
  assert.equal(calibratedLevel(exact).level, 0.05);
  // Fewer than k replicates reject anywhere: 0.10.
  assert.equal(calibratedLevel([0.01, ...Array.from({ length: 99 }, () => null)]).level, 0.1);
  // Ties at the k-th step down to the next distinct value, or to 0.
  assert.equal(calibratedLevel([0.001, 0.001, 0.5, 0.6, 0.7, 0.8, 0.9, 0.9, 0.9, 0.9]).level, 0);
  const tied = [0.01, 0.02, ...Array.from({ length: 10 }, () => 0.03), ...Array.from({ length: 88 }, () => 0.9)];
  assert.equal(calibratedLevel(tied).level, 0.02, "10 replicates tie at 0.03, so 0.03 would admit 12 > 10");
  // 400 replicates: k = 40; the size at the level is at most 40/401.
  const r400 = calibratedLevel(Array.from({ length: 400 }, (_, i) => (i + 1) / 1000));
  assert.equal(r400.k, 40);
  assert.equal(r400.level, 0.04);
  const cs = conditionalSize(40, 400);
  assert.ok(Math.abs(cs.mean - 40 / 401) < 1e-12 && Math.abs(cs.sd - 0.01495) < 2e-4, `${cs.sd}`);
  assert.equal(CALIBRATION.alpha, 0.1);
});

test("the configured GARCH has a finite fourth moment; the earlier (0.08, 0.90) one did not", () => {
  assert.equal(finiteFourthMoment(CALIBRATION.garch, CALIBRATION.tDf), true);
  assert.equal(finiteFourthMoment({ alpha: 0.08, beta: 0.9 }, 5), false);
  assert.equal(finiteFourthMoment({ alpha: 0.05, beta: 0.9 }, 4), false, "t(4) has no fourth moment");
  assert.ok(Math.abs(CALIBRATION.garch.omega / (1 - CALIBRATION.garch.alpha - CALIBRATION.garch.beta) - 1) < 1e-12, "unit unconditional variance");
});

test("the calibration's record passes the step-down's checks, and the per-panel summary counts each panel's observed t", () => {
  const famFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "research", "v2", "families.jsonl");
  const { line, hash } = latestFamilyLine(famFile, "A", "research/v2/grid-2.json");
  const reps: Replicate[] = Array.from({ length: CALIBRATION.replicates }, (_, i) => ({
    seed: CALIBRATION.firstSeed + i,
    familyP: ((i * 37) % 401) / 401 + 1 / 802,
    sectionFourP: 0.5,
    draws: line.realityCheck.draws,
    G: line.realityCheck.G,
    calendars: line.realityCheck.calendars.map((c) => ({ L: c.L, draws: c.draws })),
    tested: 110,
    top: { panel: i % 4 ? "P10" : "P7", signal: "carry", h: 3, t: 2 },
    observedT: { P10: [0.1, -0.2], P7: [1.5, 2.5, -1] },
    seconds: 1,
  }));
  const rec = calibrationRecord({ reps, familyLine: hash, trialIds: [...line.trials], manifest: line.manifest, git: { head: "abc1234", clean: true }, protocolSha256: "p", loadings: {}, runAt: "t", seconds: 1 });
  assert.deepEqual(calibrationProblems(rec as never, line, hash, { protocolSha256: "p", changedSince: () => [] }), []);
  assert.equal(rec.result.k, 40);
  assert.ok(rec.result.level > 0 && rec.result.level <= 0.1);
  for (const r of reps.slice(0, 3)) checkReplicateShape(r, line);
  assert.throws(() => checkReplicateShape({ ...reps[0], G: 69 }, line), /not the family line's/);
  assert.throws(() => checkReplicateShape({ ...reps[0], calendars: reps[0].calendars.slice(1) }, line), /not the family line's/);
  const ps = panelSummary(reps);
  assert.equal(ps.P10.trials, 2);
  assert.ok(Math.abs(ps.P10.meanT2 - (0.01 + 0.04) / 2) < 1e-12);
  assert.equal(ps.P7.maxT, 2.5);
  assert.equal(ps.P7.shareTop, 0.25);
});

test("a replicate scores the family's trials on null panels, runs the reality check with draws kept and returns the studentised family p", () => {
  const panels: Partial<Record<PanelId, ExplorePanel>> = {
    P7: explorePanel(rawPanel("P7", ["a", "b", "c", "d", "e"], "1965-01", 360, 8, 0.2)),
  };
  const grid: GridTrial[] = [
    { family: "A", panel: "P7", signal: "mom_1_6", event: "relative", h: 1 },
    { family: "A", panel: "P7", signal: "mom_1_12", event: "relative", h: 3 },
  ];
  const specs = grid.map((g) => ({ id: g.signal, spec: trialSpec(g, panels.P7) }));
  const r = replicate(panels, specs, 1, { stride: 8 });
  assert.equal(r.seed, 1);
  assert.ok(r.draws >= 30, `${r.draws} draws`);
  assert.equal(r.tested, 2);
  assert.ok(r.familyP !== null && r.familyP > 0 && r.familyP <= 1);
  assert.ok(r.sectionFourP > 0 && r.sectionFourP <= 1);
  assert.ok(r.top && r.top.panel === "P7");
  assert.equal(r.calendars.length, 1);
  assert.equal(r.calendars[0].draws, r.draws);
  assert.ok(r.G >= 12, `G ${r.G}`);
  assert.equal(r.observedT.P7!.length, 2);
  const again = replicate(panels, specs, 1, { stride: 8 });
  assert.equal(again.familyP, r.familyP, "deterministic in the seed");
});

test("stream: sfc32 from SHA-256 of a key, deterministic, uniform, and different keys give unrelated streams", () => {
  const a = stream("a21-null|P9|1|factor");
  const b = stream("a21-null|P9|1|factor");
  const c = stream("a21-null|P9|2|factor");
  const xa = Array.from({ length: 1000 }, a);
  assert.deepEqual(Array.from({ length: 1000 }, b), xa);
  const xc = Array.from({ length: 1000 }, c);
  assert.ok(xa.every((x) => x >= 0 && x < 1));
  const mean = xa.reduce((s, x) => s + x, 0) / xa.length;
  assert.ok(Math.abs(mean - 0.5) < 0.03, `mean ${mean}`);
  let cov = 0;
  for (let i = 0; i < 1000; i++) cov += (xa[i] - 0.5) * (xc[i] - 0.5);
  assert.ok(Math.abs(cov / 1000 / (1 / 12)) < 0.1, "unrelated streams");
  // No shifted overlap between two keys' first 5,000 draws.
  const set = new Set(Array.from({ length: 5000 }, stream("k1")));
  assert.equal(Array.from({ length: 5000 }, stream("k2")).filter((x) => set.has(x)).length < 3, true);
  const n = normals(stream("n"));
  const zs = Array.from({ length: 20000 }, n);
  const v = zs.reduce((s, x) => s + x * x, 0) / zs.length;
  assert.ok(Math.abs(v - 1) < 0.05, `variance ${v}`);
});
