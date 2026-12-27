// Tests of family B's and family F's null-size calibrations
// (scripts/v2/family-calibrate.ts; amendments A33 (b) and A28): the null
// construction (A23's, with B's floored drift and stream keys), the replicate's
// reality check against runExploration's family step on the same panels, the
// line's reproduction, the level and the rule with ties at k = 40 and k = 20,
// the record (A33 (b)'s reports for B only), every refusal (A33's order
// included) and the worker's token. Synthetic panels and temporary files only;
// the committed records are read, and nothing here reads the cache.

import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { forecast } from "../../lib/v2/lab/forecast.ts";
import { appendTrial, familyResults, readTrials, type Trial } from "../../lib/v2/lab/ledger.ts";
import { tiltBook } from "../../lib/v2/lab/portfolio.ts";
import { explorePanel, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import { isHeldOut } from "../../lib/v2/quarantine.ts";
import type { Panel, PanelId } from "../../lib/v2/types.ts";
import { calibratedLevel, latestFamilyLine } from "./a21.ts";
import { A33_STEPS, historyProblem, inHistory } from "./a33-order.ts";
import { combinedSpecs } from "./combined-book.ts";
import { appendFamilyLine, evaluateTrial, finiteOrNull, panelState, parseFamilyLines, POST_HOC_A24_LABEL, rng, runExploration, trialSpec, type FamilyLine, type Git, type GridTrial } from "./explore.ts";
import {
  A23_STREAM,
  A33_DIAGNOSTICS,
  B_CALIBRATION,
  B_STREAM,
  bNullPanel,
  calibrationDir,
  calibrationJobs,
  calibrationRecord,
  calibrationRules,
  checkShape,
  checkWorker,
  driftNullPanel,
  E_LINE,
  eLineProblems,
  F_CALIBRATION,
  FAMILY_CALIBRATIONS,
  familyCheck,
  familyNullPanel,
  familyTrials,
  LATER_STEPS,
  laterStepProblems,
  lineProblems,
  lineReproduction,
  lockText,
  reproductionProblems,
  memberDrift,
  nullInputs,
  panelDrifts,
  panelRefusals,
  POST_HOC_A33_LABEL,
  replicate,
  rescoreProblems,
  RUN_FILE,
  runFamilyCalibration,
  setupRefusals,
  timeFamilyCalibration,
  usedPanels,
  writeReplicates,
  type CalibrationDeps,
  type FamilyCalibration,
  type Replicate,
} from "./family-calibrate.ts";
// The worker's check of its coordinator and --time's exit status, read through the module's namespace: a tree without
// them fails only the tests that use them, not this file's load.
import * as calibrate from "./family-calibrate.ts";
import { V2_CACHE } from "./fetch-common.ts";
import type { Launch } from "./launch.ts";
import { garchPath, normals, nullPanel, panelLoading, stream } from "./stepdown-calibrate.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "..", "..");
const FAMILIES_FILE = path.join(REPO, "research", "v2", "families.jsonl");

function rawPanel(id: PanelId, ids: string[], start: string, T: number, seed: number, rho = 0, means: readonly number[] = []): Panel {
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
      excess: Float64Array.from(months, (_, t) => (i === 0 && t % 17 === 0 ? NaN : (means[i] ?? 0) + 0.03 * (1 + i / 2) * (Math.sqrt(rho) * f[t] + Math.sqrt(1 - rho) * normal()))),
      inputs: {},
    })),
  };
}

/** A P13-like panel (P4's six economies, explored by rule): averaged, publication gap 2, carry and eligible inputs (A26, A27). */
function rawP13(T: number, seed: number): Panel {
  const p = rawPanel("P13", ["AU", "CH", "DE", "GB", "JP", "US"], "1950-01", T, seed, 0.2);
  return {
    ...p,
    averaged: true,
    publicationGap: 2,
    members: p.members.map((m, i) => ({
      ...m,
      inputs: {
        carry: Float64Array.from(p.months, (_, t) => 0.01 * Math.sin(t / 30 + i) + 0.002 * i),
        eligible: Float64Array.from(p.months, (_, t) => (i === 2 && t % 50 < 6 ? 0 : 1)),
      },
    })),
  };
}

/** B's three panels in miniature: explore members of P2 and P9 (holdout.json lists them as explored) and P7; P9's calendar ends earlier, as the real one does. */
function bPanels(): Partial<Record<PanelId, ExplorePanel>> {
  const p2 = ["Agric", "Toys", "Hshld", "Clths"];
  const p9 = ["Accruals", "AccrualsBM", "Activism1", "AnalystValue"];
  for (const id of p2) assert.equal(isHeldOut("P2", id), false);
  for (const id of p9) assert.equal(isHeldOut("P9", id), false);
  return {
    P2: explorePanel(rawPanel("P2", p2, "1960-01", 312, 1, 0.3, [0.004, -0.002, 0.001, 0.006])),
    P7: explorePanel(rawPanel("P7", ["mkt", "smb", "hml", "umd"], "1960-01", 312, 2, 0.1, [0.005, 0.001, 0.002, -0.001])),
    P9: explorePanel(rawPanel("P9", p9, "1960-01", 300, 3, 0.05, [0.003, -0.004, 0.002, 0.001])),
  };
}

const B_GRID: GridTrial[] = (["P2", "P7", "P9"] as const).flatMap((panel) => [1, 3].map((h) => ({ family: "B", panel, signal: "trend_12", event: "directional" as const, h, crossSectional: false })));
const F_GRID: GridTrial[] = [1, 3].map((h) => ({ family: "F", panel: "P13" as const, signal: "carry", event: "relative" as const, h }));

let clock = Date.parse("2026-12-23T00:00:00Z");
const now = () => new Date((clock += 1000));

/** runExploration on the panels into a temporary root: its ledger and its family line. */
async function explore(panels: Partial<Record<PanelId, ExplorePanel>>, grid: GridTrial[], family: string): Promise<{ trials: Trial[]; line: FamilyLine; root: string; ledgerFile: string }> {
  const root = mkdtempSync(path.join(tmpdir(), "v2-family-cal-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  writeFileSync(path.join(root, "research", "v2", "grid-t.json"), JSON.stringify({ trials: grid }));
  const ledgerFile = path.join(root, "research", "v2", "trials.jsonl");
  const familiesFile = path.join(root, "research", "v2", "families.jsonl");
  await runExploration({ panels, grid, gridFile: "research/v2/grid-t.json", root, ledgerFile, familiesFile, outFile: path.join(root, "research", "v2", "exploration-t.json"), stride: 1, now });
  return { trials: familyResults(readTrials(ledgerFile), family), line: latestFamilyLine(familiesFile, family, "research/v2/grid-t.json").line, root, ledgerFile };
}

// ---------------------------------------------------------------------------
// The null construction
// ---------------------------------------------------------------------------

test("memberDrift: the mean of ln(1 + r) over the readable months, floored at 0 (A33 (b)); no month gives 0; a return at or below -100% has no log return", () => {
  const d = memberDrift(Float64Array.from([0.1, NaN, -0.05, 0.02]));
  assert.equal(d.n, 3);
  assert.ok(Math.abs(d.raw - (Math.log(1.1) + Math.log(0.95) + Math.log(1.02)) / 3) < 1e-15);
  assert.equal(d.mu, d.raw);
  const neg = memberDrift([-0.1, 0.05, NaN]);
  assert.ok(neg.raw < 0);
  assert.equal(neg.mu, 0, "a negative drift is floored at 0");
  assert.deepEqual(memberDrift([NaN, NaN]), { mu: 0, raw: NaN, n: 0 });
  assert.throws(() => memberDrift([0.1, -1]), /no log return/);
  assert.throws(() => memberDrift([-1.5]), /no log return/);
});

test("with no drift and A23's keys the drift null is nullPanel exactly: σ, b, f and e are A23's", () => {
  const p = explorePanel(rawPanel("P7", ["a", "b", "c"], "1960-01", 400, 4, 0.3, [0.01, -0.01, 0]));
  for (const seed of [0, 9001]) {
    const a23 = nullPanel(p, seed);
    const zero = driftNullPanel(p, seed, { prefix: A23_STREAM, drifts: [0, 0, 0] });
    a23.members.forEach((m, i) => assert.deepEqual(zero.members[i].excess, m.excess));
    // F's null is nullPanel unchanged.
    assert.deepEqual(familyNullPanel(F_CALIBRATION, p, seed), a23);
  }
});

test("B's null is r = exp(μ + σ (b f + √(1 − b²) e)) − 1 on the readable months, with A33-B's keys and the floored drift, recomputed here from its definition", () => {
  const p = explorePanel(rawPanel("P9", ["Accruals", "AccrualsBM", "Activism1", "AnalystValue"], "1960-01", 360, 5, 0.3, [0.01, -0.01, 0.002, 0]));
  assert.equal(p.members.length, 4);
  const seed = 9002;
  const n = bNullPanel(p, seed);
  const T = p.months.length;
  const b = panelLoading(p).b;
  assert.ok(b > 0.3 && b < 0.8, `loading ${b}`);
  const f = garchPath(T, normals(stream(`A33-B|P9|${seed}|factor`)));
  let floored = 0;
  p.members.forEach((m, i) => {
    const fin = [...m.excess].filter(Number.isFinite);
    const mean = fin.reduce((s, x) => s + x, 0) / fin.length;
    const sd = Math.sqrt(fin.reduce((s, x) => s + (x - mean) ** 2, 0) / (fin.length - 1));
    const lm = fin.reduce((s, x) => s + Math.log(1 + x), 0) / fin.length;
    const mu = Math.max(0, lm);
    if (lm < 0) floored++;
    const e = garchPath(T, normals(stream(`A33-B|P9|${seed}|member|${m.id}`)));
    for (let t = 0; t < T; t++) {
      if (!Number.isFinite(m.excess[t])) {
        assert.ok(Number.isNaN(n.members[i].excess[t]), "a month without a return stays without one");
        continue;
      }
      const want = Math.exp(mu + sd * (b * f[t] + Math.sqrt(1 - b * b) * e[t])) - 1;
      assert.ok(Math.abs(n.members[i].excess[t] - want) <= 1e-12 * Math.max(1, Math.abs(want)), `${m.id} ${p.months[t]}`);
      assert.ok(n.members[i].excess[t] > -1);
    }
  });
  assert.ok(floored >= 1 && floored < 4, `${floored} floored`);
  assert.equal(panelDrifts(p).summary.floored, floored);
  assert.equal(panelDrifts(p).summary.positive, 4 - floored);
});

test("B's null: deterministic in (panel, seed); other seeds and A23's keys give other paths; the drift shifts each log return by μ, and a floored member's null has none", () => {
  const p = explorePanel(rawPanel("P2", ["Agric", "Toys", "Hshld", "Clths"], "1960-01", 300, 6, 0.2, [0.012, -0.008, 0.004, 0.006]));
  const seed = 9003;
  const n = bNullPanel(p, seed);
  assert.deepEqual(bNullPanel(p, seed), n);
  assert.notDeepEqual(bNullPanel(p, seed + 1).members[0].excess, n.members[0].excess);
  const zeros = p.members.map(() => 0);
  const zeroB = driftNullPanel(p, seed, { prefix: B_STREAM, drifts: zeros });
  const zeroA23 = driftNullPanel(p, seed, { prefix: A23_STREAM, drifts: zeros });
  assert.notDeepEqual(zeroB.members[1].excess, zeroA23.members[1].excess, "B's streams are not A23's");
  assert.equal(n.mode, "explore");
  assert.deepEqual(n.months, p.months);
  assert.equal(n.explorationFrom, p.explorationFrom);
  assert.equal(n.quarantineDigest, p.quarantineDigest);
  const { drifts, summary } = panelDrifts(p);
  assert.deepEqual(summary.members, 4);
  assert.equal(summary.floored, 1);
  assert.equal(summary.positive, 3);
  p.members.forEach((m, i) => {
    assert.deepEqual(n.members[i].inputs, m.inputs);
    const mu = drifts[i];
    for (let t = 0; t < m.excess.length; t++) {
      assert.equal(Number.isFinite(n.members[i].excess[t]), Number.isFinite(m.excess[t]), "same readable months");
      if (!Number.isFinite(m.excess[t])) continue;
      const shift = Math.log1p(n.members[i].excess[t]) - Math.log1p(zeroB.members[i].excess[t]);
      assert.ok(Math.abs(shift - mu) < 1e-12, `${m.id}: log return shifted by ${shift}, drift ${mu}`);
    }
  });
  assert.equal(drifts[1], 0);
  assert.deepEqual(n.members[1].excess, zeroB.members[1].excess, "the floored member's null has no drift");
  assert.ok(drifts[0] > 0.005 && drifts[0] < 0.02, `drift ${drifts[0]}`);
});

test("F's null keeps P13's carry and eligible inputs, averaging flag and publication gap; the trial has gap 3 and evaluateTrial lags the book's scale by the publication gap (A27)", () => {
  const p = explorePanel(rawP13(420, 7));
  assert.equal(p.members.length, 6);
  const n = familyNullPanel(F_CALIBRATION, p, 9004);
  assert.equal(n.averaged, true);
  assert.equal(n.publicationGap, 2);
  assert.equal(n.explorationFrom, p.explorationFrom);
  p.members.forEach((m, i) => {
    assert.deepEqual(Object.keys(n.members[i].inputs).sort(), ["carry", "eligible"]);
    assert.deepEqual(n.members[i].inputs, m.inputs, "the real inputs are kept");
    assert.notDeepEqual(n.members[i].excess, m.excess);
  });
  const st = panelState(n);
  const spec = trialSpec(F_GRID[1], n);
  assert.equal(spec.extra!.gap, 3);
  const ev = evaluateTrial(st, spec);
  assert.ok(ev.forecast.n > 0 && ev.book.n > 0);
  assert.equal(ev.buyAndHold, null, "a relative trial has no buy-and-hold book");
  const fc = forecast(ev.scores, st.excess, ev.fspec, st.panel.months);
  const opts = { event: spec.event, h: spec.h, gap: 3, costBp: spec.costsBp, range: st.range, months: st.panel.months };
  const withLag = (scaleLag: number) => tiltBook(st.prep, { p: fc.p, centre: fc.clim }, { ...opts, scaleLag }).stats.netSharpe;
  assert.equal(ev.book.netSharpe, withLag(2));
  assert.notEqual(ev.book.netSharpe, withLag(0));
  assert.notEqual(ev.book.netSharpe, withLag(3));
});

test("nullInputs: each panel's loading once from the real panel, and B's drifts with their summary (none for F)", () => {
  const panels = bPanels();
  const ins = nullInputs(B_CALIBRATION, panels, ["P2", "P7", "P9"]);
  for (const id of ["P2", "P7", "P9"] as const) {
    assert.equal(ins.loadings[id], panelLoading(panels[id]!).b);
    assert.deepEqual(ins.drifts[id], panelDrifts(panels[id]!).drifts);
    assert.equal(ins.panels[id].members, 4);
    assert.ok(ins.panels[id].drift!.floored >= 1);
  }
  // Counts only (R5, owner's answer 4): no mean, median or extreme of the members' real log returns is recorded or printed.
  for (const id of ["P2", "P7", "P9"] as const) assert.deepEqual(Object.keys(ins.panels[id].drift!).sort(), ["floored", "members", "positive", "readable"]);
  assert.doesNotMatch(JSON.stringify(ins.panels), /meanMu|medianMu|maxMu|meanRaw|minRaw/);
  const printed = readFileSync(path.join(HERE, "family-calibrate.ts"), "utf8");
  const driftLine = printed.split("\n").filter((l) => l.includes("drift μ (A33 (b))"));
  assert.deepEqual(driftLine, ["    if (d) log(`  ${id}: drift μ (A33 (b)): ${d.floored} of ${d.readable} members floored at 0, ${d.positive} positive`);"]);
  const f = nullInputs(F_CALIBRATION, { P13: explorePanel(rawP13(400, 8)) }, ["P13"]);
  assert.equal(f.panels.P13.drift, null);
  assert.deepEqual(f.drifts, {});
  assert.throws(() => nullInputs(B_CALIBRATION, {}, ["P2"]), /not loaded/);
});

// ---------------------------------------------------------------------------
// The replicate's reality check is runExploration's family step
// ---------------------------------------------------------------------------

test("family B: the reality check on the same panels gives runExploration's family line exactly (p, draws, G, calendars), and a replicate keeps the line's shape", async () => {
  const panels = bPanels();
  const { trials, line, ledgerFile } = await explore(panels, B_GRID, "B");
  assert.equal(trials.length, 6);
  assert.deepEqual(usedPanels(trials), ["P2", "P7", "P9"]);
  const fc = familyCheck(panels, trials);
  const rc = line.realityCheck;
  assert.ok(rc.p !== null && rc.p > 0 && rc.p <= 1 && rc.pNetSharpe !== null, "a finite p: the comparison is not of two NaNs");
  assert.ok(rc.draws > 200 && rc.finiteDraws.bss === rc.draws, `${rc.draws} draws`);
  assert.ok(fc.trials.every((t) => Number.isFinite(t.bss) && Number.isFinite(t.netSharpe)), "every trial is scored");
  assert.equal(finiteOrNull(fc.p), rc.p);
  assert.equal(finiteOrNull(fc.pNetSharpe), rc.pNetSharpe);
  assert.equal(fc.draws, rc.draws);
  assert.deepEqual(fc.finiteDraws, rc.finiteDraws);
  assert.equal(fc.G, rc.G);
  assert.equal(fc.G, 14, "trend_12 reads 11 months, h 3");
  assert.deepEqual(fc.calendars, rc.calendars);
  assert.equal(fc.calendars.length, 3);
  assert.ok(fc.calendars[2].draws < fc.calendars[0].draws, "P9's shorter calendar has fewer draws (paired)");
  assert.deepEqual(fc.trials.map((t) => t.id), line.trials);
  assert.deepEqual({ bss: finiteOrNull(fc.observed.bss), bssTrial: fc.observed.bssTrial, netSharpe: finiteOrNull(fc.observed.netSharpe), netSharpeTrial: fc.observed.netSharpeTrial }, line.observedBest);
  // The coordinator's reproduction of the line on the real panels (stepdown.ts's precedent) passes here, and any
  // difference in p, p on net Sharpe, draws, finite draws, G, a calendar, the observed best or the trials is refused.
  const ok = lineReproduction(panels, trials, line);
  assert.deepEqual(ok.problems, []);
  assert.equal(finiteOrNull(ok.check!.p), rc.p);
  const off = (over: Partial<FamilyLine["realityCheck"]>, ob: Partial<FamilyLine["observedBest"]> = {}) => reproductionProblems(fc, { ...line, realityCheck: { ...rc, ...over }, observedBest: { ...line.observedBest, ...ob } }).join();
  assert.equal(off({}), "");
  assert.match(off({ p: rc.p! + 1 / (rc.draws + 1) }), /does not reproduce its line \(p /);
  assert.match(off({ pNetSharpe: null }), /p on net Sharpe/);
  assert.match(off({ draws: rc.draws - 1 }), /draws/);
  assert.match(off({ finiteDraws: { ...rc.finiteDraws, bss: rc.finiteDraws.bss - 1 } }), /finite draws/);
  assert.match(off({ G: 15 }), /G 14 vs 15/);
  assert.match(off({ calendars: rc.calendars.map((c, i) => (i === 2 ? { ...c, window: [c.window[0], "2024-12"] as [string, string] } : c)) }), /calendars/);
  assert.match(off({}, { bssTrial: line.trials.find((id) => id !== line.observedBest.bssTrial)! }), /observed best/);
  assert.match(off({}, { netSharpe: line.observedBest.netSharpe! + 1e-6 }), /observed best/);
  assert.match(reproductionProblems(fc, { ...line, trials: [...line.trials].reverse() }).join(), /trials/);
  assert.match(lineReproduction(panels, [{ ...trials[0], quarantineDigest: "x" }, ...trials.slice(1)], line).problems.join(), /failed: .*another quarantine digest/);
  assert.equal(lineReproduction(panels, [{ ...trials[0], quarantineDigest: "x" }], line).check, null);
  // Each trial's values are its ledger line's (A5: directional trials report buy-and-hold).
  const ledger = familyResults(readTrials(ledgerFile), "B");
  fc.trials.forEach((t, i) => {
    assert.equal(finiteOrNull(t.bss), ledger[i].metrics!.bss);
    assert.equal(finiteOrNull(t.netSharpe), ledger[i].metrics!.netSharpe);
    assert.equal(finiteOrNull(t.bhNetSharpe!), ledger[i].metrics!.bhNetSharpe);
  });
  // The data are the ledger's: no trial re-scores differently; on changed data the changed panel's trials do.
  assert.deepEqual(rescoreProblems(panels, trials), []);
  const changed = { ...panels, P7: { ...panels.P7!, members: panels.P7!.members.map((m) => ({ ...m, excess: Float64Array.from(m.excess, (v) => v * 1.01) })) } };
  const probs = rescoreProblems(changed, trials);
  assert.equal(probs.length, 2);
  assert.ok(probs.every((x) => /P7\/trend_12/.test(x)));
  // A replicate: B's null on every panel, then the same check; its shape is the line's.
  const r = replicate(B_CALIBRATION, panels, trials, 9005);
  checkShape(r, line);
  assert.ok(r.familyP !== null && r.trials.every((t) => t.bss !== null && t.netSharpe !== null), "the null replicate is scored");
  const nulls = { P2: bNullPanel(panels.P2!, 9005), P7: bNullPanel(panels.P7!, 9005), P9: bNullPanel(panels.P9!, 9005) };
  const direct = familyCheck(nulls, trials);
  assert.equal(r.familyP, finiteOrNull(direct.p));
  assert.equal("pNetSharpe" in r, false, "no calibration of the p on net Sharpe is declared, so a replicate keeps none");
  assert.deepEqual(r.trials, direct.trials.map((t) => ({ bss: finiteOrNull(t.bss), netSharpe: finiteOrNull(t.netSharpe), bhNetSharpe: finiteOrNull(t.bhNetSharpe!) })));
  assert.ok(r.trials.every((t) => t.bhNetSharpe !== null), "every B trial is directional and reports buy-and-hold (A5)");
  const ins = nullInputs(B_CALIBRATION, panels, ["P2", "P7", "P9"]);
  assert.deepEqual({ ...replicate(B_CALIBRATION, panels, trials, 9005, ins), seconds: 0 }, { ...r, seconds: 0 }, "precomputed loadings and drifts give the same replicate");
  assert.notEqual(replicate(B_CALIBRATION, panels, trials, 9006, ins).familyP, null);
  // The trial order and digests are the ledger's.
  assert.throws(() => familyCheck(panels, [{ ...trials[0], quarantineDigest: "x" }]), /another quarantine digest/);
  assert.throws(() => familyCheck(panels, [{ ...trials[0], specHash: trials[1].specHash }]), /hashes to/);
  assert.throws(() => replicate(B_CALIBRATION, { P2: panels.P2 }, trials, 1), /P7 is not loaded/);
});

test("family F: the reality check on a P13-like panel gives runExploration's family line exactly, with gap 3 and the scale lag", async () => {
  const panels = { P13: explorePanel(rawP13(400, 9)) };
  const { trials, line } = await explore(panels, F_GRID, "F");
  assert.equal(trials.length, 2);
  assert.ok(trials.every((t) => t.spec.extra?.gap === 3));
  const fc = familyCheck(panels, trials);
  const rc = line.realityCheck;
  assert.ok(rc.p !== null && rc.p > 0 && rc.p <= 1 && rc.draws > 200, `p ${rc.p}, ${rc.draws} draws`);
  assert.ok(fc.trials.every((t) => Number.isFinite(t.bss) && Number.isFinite(t.netSharpe)), "every trial is scored");
  assert.equal(finiteOrNull(fc.p), rc.p);
  assert.equal(finiteOrNull(fc.pNetSharpe), rc.pNetSharpe);
  assert.equal(fc.draws, rc.draws);
  assert.deepEqual(fc.finiteDraws, rc.finiteDraws);
  assert.equal(fc.G, 6, "carry reads month t only; h 3; gap 3");
  assert.equal(fc.G, rc.G);
  assert.deepEqual(fc.calendars, rc.calendars);
  assert.deepEqual(reproductionProblems(fc, line), [], "the coordinator's reproduction of the line passes");
  assert.ok(fc.trials.every((t) => t.bhNetSharpe === null));
  const r = replicate(F_CALIBRATION, panels, trials, 9007);
  checkShape(r, line);
  assert.ok(r.familyP !== null && r.trials.every((t) => t.bss !== null && t.netSharpe !== null), "the null replicate is scored");
  assert.equal(r.familyP, finiteOrNull(familyCheck({ P13: nullPanel(panels.P13, 9007) }, trials).p), "F's replicate is A23's null unchanged");
});

// ---------------------------------------------------------------------------
// The level, the rule and the record
// ---------------------------------------------------------------------------

const realLine = (cal: FamilyCalibration) => latestFamilyLine(FAMILIES_FILE, cal.family, cal.gridFile);

/** Replicates with the line's shape, the given family p values and per-trial values. */
function reps(cal: FamilyCalibration, line: FamilyLine, ps: readonly (number | null)[], trialsOf: (i: number) => Replicate["trials"] = () => line.trials.map(() => ({ bss: -0.001, netSharpe: -0.1, bhNetSharpe: null }))): Replicate[] {
  const rc = line.realityCheck;
  return ps.map((familyP, i) => ({ seed: cal.firstSeed + i, familyP, draws: rc.draws, finiteDraws: rc.finiteDraws, G: rc.G, calendars: rc.calendars.map((c) => ({ ...c, window: [c.window[0], c.window[1]] as [string, string] })), trials: trialsOf(i), seconds: 1 }));
}

function record(cal: FamilyCalibration, rs: readonly Replicate[]) {
  const { line, hash } = realLine(cal);
  return calibrationRecord(cal, { reps: rs, line, lineSha256: hash, reproduced: { p: line.realityCheck.p, pNetSharpe: line.realityCheck.pNetSharpe }, manifest: line.manifest, quarantineDigests: line.quarantineDigests, git: { head: "abc1234", clean: true }, protocolSha256: "p", panels: {}, runAt: "t", seconds: 1 });
}

const fill = (n: number, v: number | null) => Array.from({ length: n }, () => v);

test("the level and the rule with ties: B at 0.10 with k = 40, F at 0.05 with k = 20; the line's p decides at α* inclusive", () => {
  for (const [cal, k] of [[B_CALIBRATION, 40], [F_CALIBRATION, 20]] as const) {
    const { line } = realLine(cal);
    const lineP = line.realityCheck.p!;
    assert.equal(lineP, cal.line.p);
    // k − 1 replicates below the line's p and one at it: α* is the line's p, which is at most α*.
    let rec = record(cal, reps(cal, line, [...fill(k - 1, 0.001), lineP, ...fill(400 - k, 0.9)]));
    assert.equal(rec.result.k, k);
    assert.equal(rec.result.level, lineP);
    assert.equal(rec.result.rule.holds, true);
    assert.equal(rec.result.rule.decision, cal.decision.holds);
    // Three tie at the line's p (k + 1 at or below it): step down to the next value, below the line's p.
    rec = record(cal, reps(cal, line, [...fill(k - 2, 0.001), lineP, lineP, lineP, ...fill(400 - k - 1, 0.9)]));
    assert.equal(rec.result.level, 0.001);
    assert.equal(rec.result.rule.holds, false);
    assert.equal(rec.result.rule.decision, cal.decision.fails);
    assert.equal(rec.result.familyRejectionAtLevel, (k - 2) / 400);
    // The k-th smallest just below the line's p: removed.
    rec = record(cal, reps(cal, line, [...fill(k - 1, 0.001), lineP - 1e-9, ...fill(400 - k, 0.9)]));
    assert.equal(rec.result.rule.holds, false);
    // No size problem: α* is the nominal level, and the line's p is below it.
    rec = record(cal, reps(cal, line, Array.from({ length: 400 }, (_, i) => 0.2 + i / 1000)));
    assert.equal(rec.result.level, cal.alpha);
    assert.equal(rec.result.rule.holds, true);
    assert.equal(rec.result.tieStepBelowNominal, false);
    // Every replicate ties: no level above 0 qualifies, so α* is 0 and the entries go.
    rec = record(cal, reps(cal, line, fill(400, 0.001)));
    assert.equal(rec.result.level, 0);
    assert.equal(rec.result.rule.holds, false);
    assert.equal(rec.result.tieStepBelowNominal, false, "the k-th smallest is below the nominal level");
    // calibratedLevel's order: a tie at a k-th smallest above the nominal level steps below it (here to the largest p
    // under the tie) though fewer than k replicates are at or below the nominal level; the record flags it.
    rec = record(cal, reps(cal, line, [...fill(k - 1, 0.001), ...fill(401 - k, 0.9)]));
    assert.equal(rec.result.level, 0.001);
    assert.equal(rec.result.kthSmallest, 0.9);
    assert.equal(rec.result.tieStepBelowNominal, true);
    assert.equal(rec.result.rule.holds, false);
    // A family p that is not finite counts as not rejecting, and R stays 400.
    rec = record(cal, reps(cal, line, [...fill(k, 0.001), ...fill(400 - k, null)]));
    assert.equal(rec.result.level, 0.001);
    assert.equal(rec.result.notFinite, 400 - k);
    assert.equal(calibratedLevel([...fill(k - 1, 0.001), ...fill(401 - k, null)], cal.alpha).level, cal.alpha, "fewer than k finite p values: the nominal level");
    assert.deepEqual(rec.result.rule.entries, cal.entries.map((e) => e.position));
  }
  assert.equal(calibratedLevel(fill(400, 0.5), 0.1).k, 40);
  assert.equal(calibratedLevel(fill(400, 0.5), 0.05).k, 20);
});

test("the record: labels, settings, the line and its reproduction, the reading of A23's form; for B only, A33 (b)'s share of replicates meeting the rule at α* and each replicate's best net Sharpe beside its buy-and-hold; F's record says why E is not calibrated", () => {
  const { line, hash } = realLine(B_CALIBRATION);
  const ids = line.trials;
  const lineP = line.realityCheck.p!;
  const T = (v: [number, number, number][]): Replicate["trials"] => v.map(([bss, netSharpe, bhNetSharpe]) => ({ bss, netSharpe, bhNetSharpe }));
  const none = T(ids.map(() => [-0.001, -0.2, 0.3]));
  const trialsOf = (i: number) => {
    if (i === 0) return T([[-0.001, 0.4, 0.3], [0.002, 0.4, 0.1], [0.001, -0.1, 0.3], [-0.001, 0.1, 0.3], [-0.002, 0.2, 0.3], [-0.003, 0.3, 0.3]]); // meets (trial 2); best: the first 0.4
    if (i === 1) return T([[0.002, -0.1, 0.3], [-0.001, 0.2, 0.5], [0.001, -0.1, 0.3], [-0.001, 0.1, 0.3], [-0.002, 0.2, 0.3], [-0.003, 0.3, 0.3]]); // p low, but no trial has both > 0
    if (i === 2) return T([[0.001, 0.05, 0.3], ...ids.slice(1).map(() => [-0.001, -0.2, 0.3] as [number, number, number])]); // p at α*: meets
    if (i < 40) return none; // p below α*, no trial with both > 0
    return T(ids.map(() => [0.002, 0.3, 0.3])); // p above α*: does not meet
  };
  // The 40th smallest p is the line's: α* is the line's p.
  const ps = [0.001, 0.001, 0.002, ...fill(36, 0.001), lineP, ...Array.from({ length: 360 }, (_, i) => 0.2 + i / 1000)];
  ps[2] = lineP;
  ps[39] = 0.003;
  const rs = reps(B_CALIBRATION, line, ps, trialsOf);
  const rec = record(B_CALIBRATION, rs);
  assert.equal(rec.label, POST_HOC_A33_LABEL);
  assert.equal(POST_HOC_A33_LABEL, "post hoc (A33)");
  assert.match(rec.about, /post hoc \(A33\)/);
  assert.match(rec.about, /A33-B\|<panel>\|<seed>\|<path>/);
  assert.match(rec.about, /seeds 2801 to 3200/);
  assert.equal(rec.config.firstSeed, 2801);
  assert.equal(rec.config.lastSeed, 3200);
  assert.equal(rec.config.alpha, 0.1);
  assert.equal(rec.config.stride, 1);
  assert.deepEqual(rec.config.garch, { omega: 0.05, alpha: 0.05, beta: 0.9 });
  assert.equal(rec.familyLine.sha256, hash);
  assert.equal(rec.familyLine.p, lineP);
  assert.deepEqual(rec.trialIds, ids);
  assert.equal(rec.trials, 6);
  assert.equal(rec.result.level, lineP);
  assert.equal(rec.result.rule.holds, true);
  assert.equal(rec.result.meetsRuleAtLevel!.replicates, 2);
  assert.equal(rec.result.meetsRuleAtLevel!.share, 2 / 400);
  assert.deepEqual(rec.replicates.slice(0, 4).map((r) => r.meetsRuleAtLevel), [true, false, true, false]);
  assert.deepEqual(rec.replicates[0].best, { trial: ids[0], netSharpe: 0.4, bhNetSharpe: 0.3 }, "ties go to the first trial");
  assert.deepEqual(rec.replicates[1].best, { trial: ids[5], netSharpe: 0.3, bhNetSharpe: 0.3 });
  assert.equal(rec.replicates[0].trials!.length, 6);
  assert.equal(rec.result.sizeAtLevel.unconditionalAtMost, 40 / 401);
  assert.equal(rec.result.draws, 739);
  // Only what A33 (b) declares: no summary of the best net Sharpe pairs, and no replicate's p on net Sharpe.
  assert.equal("bestNetSharpe" in rec.result, false);
  assert.deepEqual(Object.keys(rec.replicates[0]).sort(), ["best", "draws", "familyP", "finiteDraws", "meetsRuleAtLevel", "seed", "trials"]);
  assert.match(rec.about, /Also reported, deciding nothing, as A33 \(b\) declares/);
  // The line's reproduction on the real panels, and the reading of A23's form, fixed before the run.
  assert.deepEqual(rec.familyLine.reproduced, { p: lineP, pNetSharpe: line.realityCheck.pNetSharpe });
  assert.match(rec.about, /reproduced its line \(familyLine\.reproduced\)/);
  assert.match(rec.about, /a21\.ts calibratedLevel's value, A23's form as A23's own calibration computed it/);
  assert.match(rec.about, /The rule applies to that value as computed/);
  assert.doesNotMatch(rec.about, /E's A28 calibration/);
  // F: its own label (A24), A23's keys and seeds, k = 20. A28 declares no report beside α* and its lock covers F's
  // calibration, so the record holds α*, the rule and each replicate's family p only.
  const f = realLine(F_CALIBRATION).line;
  const frec = record(F_CALIBRATION, reps(F_CALIBRATION, f, Array.from({ length: 400 }, (_, i) => 0.2 + i / 1000), () => [{ bss: 0.001, netSharpe: 0.2, bhNetSharpe: null }, { bss: 0.002, netSharpe: 0.1, bhNetSharpe: null }]));
  assert.equal(frec.label, POST_HOC_A24_LABEL);
  assert.match(frec.about, /a21-null\|<panel>\|<seed>\|<path>/);
  assert.match(frec.about, /seeds 2001 to 2400/);
  assert.equal(frec.result.k, 20);
  assert.equal(frec.result.level, 0.05);
  assert.equal(frec.result.rule.holds, true);
  assert.equal(frec.result.rule.decision, "entry 2 stays (A28)");
  for (const key of ["meetsRuleAtLevel", "bestNetSharpe"]) assert.equal(key in frec.result, false, key);
  for (const r of frec.replicates) assert.deepEqual(Object.keys(r).sort(), ["draws", "familyP", "finiteDraws", "seed"]);
  assert.doesNotMatch(frec.about, /Also reported/);
  assert.match(frec.about, /The rule applies to that value as computed/);
  assert.deepEqual(frec.familyLine.reproduced, { p: f.realityCheck.p, pNetSharpe: f.realityCheck.pNetSharpe });
  // E's A28 calibration is out of scope, and F's record says why.
  assert.match(frec.about, /E's A28 calibration is not run: E placed no entry \(its grid-3 line's p, 0\.0514, is above 0\.05\), so its α\* could remove nothing/);
  assert.match(frec.about, /no E replicate \(P12, seeds 2001 to 2400\) and no replicate of E's ρ diagnostic \(seeds 2401 to 2800\)/);
  // The records are JSON with no NaN.
  assert.doesNotMatch(JSON.stringify(rec), /NaN/);
  assert.doesNotMatch(JSON.stringify(frec), /NaN/);
});

test("checkShape: a replicate must have the line's draws, G and every calendar's panel, window, length and draws", () => {
  for (const cal of [B_CALIBRATION, F_CALIBRATION]) {
    const { line } = realLine(cal);
    const [r] = reps(cal, line, [0.5]);
    checkShape(r, line);
    assert.throws(() => checkShape({ ...r, G: r.G - 1 }, line), /not the family line's/);
    assert.throws(() => checkShape({ ...r, draws: r.draws + 1 }, line), /not the family line's/);
    assert.throws(() => checkShape({ ...r, calendars: r.calendars.map((c, i) => (i ? c : { ...c, L: c.L + 1 })) }, line), /not the family line's/);
    assert.throws(() => checkShape({ ...r, calendars: r.calendars.map((c, i) => (i ? c : { ...c, window: [c.window[0], "2026-09"] as [string, string] })) }, line), /not the family line's/);
    assert.throws(() => checkShape({ ...r, calendars: r.calendars.map((c, i) => (i ? c : { ...c, panel: "P1" })) }, line), /not the family line's/);
    assert.throws(() => checkShape({ ...r, calendars: [] }, line), /not the family line's/);
  }
});

// ---------------------------------------------------------------------------
// The family lines the calibrations name
// ---------------------------------------------------------------------------

test("the pinned lines are the committed ones: B's grid-2 line (6 trials on P2, P7, P9; p 0.0419; 739 draws; G 14) and F's grid-3 line (2 trials on P13; p 0.0256; 742 draws; G 6); the ledger's trials are theirs", () => {
  for (const cal of [B_CALIBRATION, F_CALIBRATION]) {
    const { line, hash } = realLine(cal);
    assert.deepEqual(lineProblems(cal, line, hash), [], cal.family);
    const ft = familyTrials(cal, REPO);
    assert.deepEqual(ft.problems, []);
    assert.equal(ft.hash, cal.line.sha256);
    assert.deepEqual(ft.trials.map((t) => t.specHash), line.trials);
    for (const t of ft.trials) assert.equal(t.quarantineDigest, line.quarantineDigests[t.spec.panel], "each trial ran under its panel's recorded digest");
    for (const e of cal.entries) assert.ok(line.trials.includes(e.specHash));
    assert.equal(cal.replicates, 400);
    assert.equal(cal.stride, 1);
    assert.equal(FAMILY_CALIBRATIONS[cal.family], cal);
  }
  const b = familyTrials(B_CALIBRATION, REPO).trials;
  assert.deepEqual(usedPanels(b), ["P2", "P7", "P9"]);
  assert.ok(b.every((t) => t.spec.signal === "trend_12" && t.spec.event === "directional" && t.spec.extra?.crossSectional === false));
  assert.deepEqual(B_CALIBRATION.entries.map((e) => [e.position, b.find((t) => t.specHash === e.specHash)!.spec.h, b.find((t) => t.specHash === e.specHash)!.spec.panel]), [[4, 3, "P9"], [5, 1, "P9"]]);
  const f = familyTrials(F_CALIBRATION, REPO).trials;
  assert.deepEqual(usedPanels(f), ["P13"]);
  assert.ok(f.every((t) => t.spec.signal === "carry" && t.spec.event === "relative" && t.spec.extra?.gap === 3));
  assert.equal(f.find((t) => t.specHash === F_CALIBRATION.entries[0].specHash)!.spec.h, 3);
  // Seeds: B's 2801..3200 (A33 (b)) are distinct from A23's 1..400 and A28's 2001..2800; F's are A28's 2001..2400.
  assert.deepEqual([B_CALIBRATION.firstSeed, F_CALIBRATION.firstSeed], [2801, 2001]);
  assert.deepEqual([B_CALIBRATION.alpha, F_CALIBRATION.alpha], [0.1, 0.05]);
  assert.deepEqual([B_CALIBRATION.outFile, F_CALIBRATION.outFile], ["research/v2/b-calibration.json", "research/v2/f-calibration.json"]);
  assert.deepEqual([B_CALIBRATION.a33Reports, F_CALIBRATION.a33Reports], [true, false], "A33 (b)'s reports are B's only");
  // E's latest line (A28): grid 3's, its p above 0.05, so E placed no entry and its calibration is not run (F's record says so).
  const e = latestFamilyLine(FAMILIES_FILE, E_LINE.family, E_LINE.gridFile).line;
  assert.equal(e.realityCheck.p, E_LINE.p);
  assert.ok(e.realityCheck.p! > E_LINE.level);
  assert.deepEqual(eLineProblems(REPO), []);
  // Any change to the line is a problem.
  const { line, hash } = realLine(B_CALIBRATION);
  const bad = (over: Partial<FamilyLine["realityCheck"]>) => lineProblems(B_CALIBRATION, { ...line, realityCheck: { ...line.realityCheck, ...over } }, hash);
  assert.match(bad({ p: 0.05 }).join(), /p 0.05, not/);
  assert.match(bad({ draws: 738 }).join(), /738 draws/);
  assert.match(bad({ G: 13 }).join(), /G 13/);
  assert.match(bad({ calendars: line.realityCheck.calendars.slice(1) }).join(), /calendars/);
  assert.match(lineProblems(B_CALIBRATION, line, "0".repeat(64)).join(), /SHA-256/);
  assert.match(lineProblems(B_CALIBRATION, { ...line, trials: line.trials.slice(0, 5) }, hash).join(), /5 trials.*entry/);
  assert.match(lineProblems(F_CALIBRATION, line, hash).join(), /family B, not F/);
});

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

/** A temporary root holding copies of the committed ledger and family lines. */
function refusalRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "v2-family-cal-refusals-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  // As the files stand at step 2 of A33's order: the lines before the first of a later step's family (a prefix keeps
  // each hash chain), so these tests still hold once family I's grid has run.
  const later = LATER_STEPS.flatMap((s) => s.families);
  const prefix = (f: string, family: (o: { family?: string; spec?: { family?: string } }) => string | undefined) => {
    const lines = readFileSync(path.join(REPO, "research", "v2", f), "utf8").slice(0, -1).split("\n");
    const cut = lines.findIndex((l) => later.includes(family(JSON.parse(l)) ?? ""));
    const kept = cut < 0 ? lines : lines.slice(0, cut);
    writeFileSync(path.join(root, "research", "v2", f), kept.length ? `${kept.join("\n")}\n` : "");
  };
  prefix("families.jsonl", (o) => o.family);
  prefix("trials.jsonl", (o) => o.spec?.family);
  return root;
}

/** The refusals' roots: a temporary root and its cache root, which is not named .cache (no .cache directory is touched). */
const at = (root: string) => ({ root, cacheRoot: path.join(root, "cache-v2") });

/** A fake git: HEAD abc1234; every path tracked unless listed untracked; status lines by path; HEAD's files as given (by default the diagnostics only); the files HEAD's history touched (none by default); the cache git-ignored unless told otherwise. */
function fakeGit(o: { untracked?: string[]; status?: Record<string, string>; committed?: Record<string, string>; history?: string[]; noHead?: boolean; ignored?: boolean } = {}): Git {
  return (args) => {
    if (args[0] === "rev-parse") {
      if (o.noHead) throw new Error("no HEAD");
      return "abc1234\n";
    }
    if (args[0] === "ls-files") return args.slice(2).filter((f) => !(o.untracked ?? []).includes(f)).join("\n");
    if (args[0] === "status") return args.slice(4).map((p) => o.status?.[p] ?? "").filter(Boolean).join("\n");
    if (args[0] === "show") {
      const text = (o.committed ?? { [A33_DIAGNOSTICS]: "{}" })[args[1].replace(/^HEAD:/, "")];
      if (text === undefined) throw new Error("not in HEAD");
      return text;
    }
    if (args[0] === "log") return (o.history ?? []).includes(args[args.length - 1]) ? "abc1234\n" : "";
    if (args[0] === "check-ignore") {
      if (o.ignored === false) throw new Error("not ignored");
      return "";
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
}

test("refusals before any panel is read: the output exists, is committed, is in git history or was staged; the working directory exists or is not git-ignored; rules, (e)'s diagnostics, ledger, family lines, grid (and F's pins) not committed and unchanged; code not clean; the diagnostics not committed", () => {
  const root = refusalRoot();
  for (const cal of [B_CALIBRATION, F_CALIBRATION]) assert.deepEqual(setupRefusals(cal, { ...at(root), git: fakeGit() }), [], cal.family);
  const out = path.join(root, B_CALIBRATION.outFile);
  writeFileSync(out, "{}");
  assert.match(setupRefusals(B_CALIBRATION, { ...at(root), git: fakeGit() }).join("\n"), /b-calibration.json exists/);
  assert.deepEqual(setupRefusals(F_CALIBRATION, { ...at(root), git: fakeGit() }), [], "B's output does not stop F");
  const clean = refusalRoot();
  assert.match(setupRefusals(B_CALIBRATION, { ...at(clean), git: fakeGit({ committed: { [A33_DIAGNOSTICS]: "{}", [B_CALIBRATION.outFile]: "{}" } }) }).join("\n"), /b-calibration.json is committed/);
  // Committed once and removed by a later commit: still refused (A33's order: each step runs once).
  assert.deepEqual(setupRefusals(B_CALIBRATION, { ...at(clean), git: fakeGit({ history: [B_CALIBRATION.outFile] }) }), ["research/v2/b-calibration.json is in git history (it was committed and then removed: A33 (b)'s calibration runs once)"]);
  assert.deepEqual(setupRefusals(F_CALIBRATION, { ...at(clean), git: fakeGit({ history: [B_CALIBRATION.outFile] }) }), [], "B's history does not stop F");
  writeFileSync(path.join(clean, "research", "v2", "f-calibration.json.tmp-123"), "");
  assert.match(setupRefusals(F_CALIBRATION, { ...at(clean), git: fakeGit() }).join("\n"), /a staged f-calibration.json.tmp-123 exists/);
  assert.deepEqual(setupRefusals(B_CALIBRATION, { ...at(clean), git: fakeGit() }), []);
  // The family's working directory, which a run makes before its first replicate and never removes: a leftover worker file
  // (a run stopped before its record) refuses; so does a cache git would not ignore.
  const work = refusalRoot();
  const fDir = calibrationDir(F_CALIBRATION, at(work).cacheRoot);
  mkdirSync(fDir, { recursive: true });
  writeFileSync(path.join(fDir, "worker-0.jsonl"), "{}\n");
  assert.deepEqual(setupRefusals(F_CALIBRATION, { ...at(work), git: fakeGit() }), ["cache-v2/f-calibration exists: a family F calibration started there (no coordinator.json names the run) (A28: it runs once; if that run stopped before writing its record, remove the directory by hand and say so in the write-up)"]);
  assert.deepEqual(setupRefusals(B_CALIBRATION, { ...at(work), git: fakeGit() }), [], "F's directory does not stop B");
  assert.deepEqual(setupRefusals(B_CALIBRATION, { ...at(work), git: fakeGit({ ignored: false }) }), ["cache-v2/b-calibration is not git-ignored (the working directory must outlive git stash -u and git clean -f)"]);
  // The real runs' directories are the step-2 directories A33's order names, under the git-ignored cache.
  for (const cal of [B_CALIBRATION, F_CALIBRATION]) {
    assert.equal(calibrationDir(cal), path.join(V2_CACHE, `${cal.family.toLowerCase()}-calibration`));
    assert.ok(A33_STEPS.some((s) => s.step === 2 && s.records.includes(cal.outFile) && s.dirs.includes(path.basename(calibrationDir(cal)))), cal.family);
  }
  const fresh = refusalRoot();
  const refused = (cal: FamilyCalibration, git: Git) => setupRefusals(cal, { ...at(fresh), git }).join("\n");
  for (const f of ["research/v2/PROTOCOL.md", "lib/v2/quarantine.ts", "research/v2/holdout.json", "research/v2/trials.jsonl", "research/v2/families.jsonl"]) {
    assert.match(refused(B_CALIBRATION, fakeGit({ untracked: [f] })), new RegExp(`not committed: ${f}`), f);
    assert.match(refused(F_CALIBRATION, fakeGit({ status: { [f]: ` M ${f}` } })), new RegExp(` M ${f}`), f);
  }
  assert.match(refused(B_CALIBRATION, fakeGit({ untracked: ["research/v2/grid-2.json"] })), /not committed: research\/v2\/grid-2.json/);
  assert.equal(refused(F_CALIBRATION, fakeGit({ untracked: ["research/v2/grid-2.json"] })), "", "B's grid binds B only");
  assert.match(refused(F_CALIBRATION, fakeGit({ untracked: ["research/v2/grid-3.json"] })), /grid-3.json/);
  assert.match(refused(F_CALIBRATION, fakeGit({ untracked: ["research/v2/a24-pins.json"] })), /a24-pins.json/, "F's panel is built from the A24 pins");
  assert.equal(refused(B_CALIBRATION, fakeGit({ untracked: ["research/v2/a24-pins.json"] })), "");
  for (const code of ["lib/v2", "lib/regime", "scripts/v2", "scripts/macro-common.ts"]) assert.match(refused(B_CALIBRATION, fakeGit({ status: { [code]: `?? ${code}/x.ts` } })), /\?\? /, code);
  assert.match(refused(B_CALIBRATION, fakeGit({ noHead: true })), /no git HEAD/);
  assert.match(refused(B_CALIBRATION, fakeGit({ committed: {} })), /a33-diagnostics.json is not committed: A33's Stage 2 order runs \(e\)'s diagnostics first/);
  assert.match(refused(F_CALIBRATION, fakeGit({ committed: {} })), /a33-diagnostics.json is not committed/);
  // (e)'s diagnostics are bound as the rules are: changed, deleted or untracked since their commit is refused, though HEAD has them.
  assert.ok(calibrationRules(B_CALIBRATION).includes(A33_DIAGNOSTICS) && calibrationRules(F_CALIBRATION).includes(A33_DIAGNOSTICS));
  for (const line of [` M ${A33_DIAGNOSTICS}`, ` D ${A33_DIAGNOSTICS}`, `D  ${A33_DIAGNOSTICS}`]) {
    for (const cal of [B_CALIBRATION, F_CALIBRATION]) assert.ok(refused(cal, fakeGit({ status: { [A33_DIAGNOSTICS]: line } })).includes(`(${line})`), `${cal.family}: ${line}`);
  }
  assert.match(refused(B_CALIBRATION, fakeGit({ untracked: [A33_DIAGNOSTICS] })), /not committed: research\/v2\/a33-diagnostics.json/);
  assert.ok(!existsSync(path.join(fresh, B_CALIBRATION.outFile)));
});

test("refusals: A33's order (a later step has run or started: family I's or family H's trials or line, family I's report in the working tree or in git history, or its working directory), and E's line, which F's record describes", () => {
  // A later step's grid ledgers its trials before its one run (A33 (f), (g)): one declaration refuses both calibrations.
  const spec = (family: string) => trialSpec({ family, panel: "P9", signal: "trend_12", event: "directional", h: 3, crossSectional: false });
  assert.deepEqual(
    LATER_STEPS.map((s) => [s.step, s.families]),
    [
      [3, ["I"]],
      [5, ["H"]],
      [8, []],
    ],
  );
  const H = combinedSpecs()[0];
  for (const s of LATER_STEPS.filter((x) => x.families.length)) {
    const root = refusalRoot();
    const later = () => laterStepProblems(root, fakeGit(), at(root).cacheRoot);
    assert.deepEqual(later(), []);
    appendTrial({ spec: s.families[0] === "H" ? H : spec(s.families[0]), quarantineDigest: "0".repeat(64), metrics: null }, { file: path.join(root, "research", "v2", "trials.jsonl"), root });
    assert.deepEqual(later(), [`${s.name} has run or started (the ledger holds its trials): A33's order runs B's and F's calibrations (step 2) before it`]);
    for (const cal of [B_CALIBRATION, F_CALIBRATION]) assert.deepEqual(setupRefusals(cal, { ...at(root), git: fakeGit() }), later(), `${cal.family} after family ${s.families[0]}'s grid`);
  }
  // Family I's line in families.jsonl (its grid's reality check) refuses too; B's and F's own lines are unchanged.
  const root = refusalRoot();
  const fam = path.join(root, "research", "v2", "families.jsonl");
  const { prev: _p, ...b } = parseFamilyLines(readFileSync(fam, "utf8")).filter((l) => l.family === "B").pop()!;
  appendFamilyLine(fam, { ...b, family: "I", gridFile: "research/v2/grid-4.json" });
  for (const cal of [B_CALIBRATION, F_CALIBRATION]) assert.deepEqual(setupRefusals(cal, { ...at(root), git: fakeGit() }), ["family I's grid (A33 (g), step 3) has run or started (families.jsonl holds its line): A33's order runs B's and F's calibrations (step 2) before it"], cal.family);
  appendTrial({ spec: spec("I"), quarantineDigest: "0".repeat(64), metrics: null }, { file: path.join(root, "research", "v2", "trials.jsonl"), root });
  assert.match(laterStepProblems(root, fakeGit(), at(root).cacheRoot).join(), /the ledger holds its trials; families\.jsonl holds its line/);
  // With no trial or line of it in the files (a reset, git checkout or git stash -u removes those), family I's report in the
  // working tree or in git history, or its working directory, still shows that its grid ran or started.
  const report = refusalRoot();
  writeFileSync(path.join(report, "research", "v2", "exploration-4.json"), "{}\n");
  assert.deepEqual(laterStepProblems(report, fakeGit(), at(report).cacheRoot), ["family I's grid (A33 (g), step 3) has run or started (research/v2/exploration-4.json exists): A33's order runs B's and F's calibrations (step 2) before it"]);
  const gone = refusalRoot();
  assert.deepEqual(laterStepProblems(gone, fakeGit({ history: ["research/v2/exploration-4.json"] }), at(gone).cacheRoot), ["family I's grid (A33 (g), step 3) has run or started (research/v2/exploration-4.json is in git history (it was committed)): A33's order runs B's and F's calibrations (step 2) before it"]);
  mkdirSync(path.join(at(gone).cacheRoot, "grid-4"), { recursive: true });
  assert.deepEqual(setupRefusals(B_CALIBRATION, { ...at(gone), git: fakeGit() }), ["family I's grid (A33 (g), step 3) has run or started (its working directory cache-v2/grid-4 exists): A33's order runs B's and F's calibrations (step 2) before it"]);
  // A git that cannot read its history cannot show the order: refused.
  const noLog: Git = (args) => {
    if (args[0] === "log") throw new Error("fatal: bad revision");
    return fakeGit()(args);
  };
  const blind = refusalRoot();
  assert.deepEqual(
    laterStepProblems(blind, noLog, at(blind).cacheRoot),
    [
      ["family I's grid (A33 (g), step 3)", "exploration-4.json"],
      ["family H's grid (A33 (f), step 5)", "exploration-5.json"],
      ["the freeze (step 8)", "config-v2.json"],
    ].map(([name, file]) => `${name} has run or started (git cannot tell whether research/v2/${file} was ever committed (fatal: bad revision)): A33's order runs B's and F's calibrations (step 2) before it`),
  );
  // A ledger that does not parse cannot show the order: refused.
  const broken = refusalRoot();
  writeFileSync(path.join(broken, "research", "v2", "trials.jsonl"), "{}\n");
  assert.match(laterStepProblems(broken, fakeGit(), at(broken).cacheRoot).join(), /A33's order cannot be checked/);
  // E's line: F's record says E placed no entry, which holds while E's latest line is grid 3's with p 0.0514. B is not concerned.
  const later = refusalRoot();
  const famLater = path.join(later, "research", "v2", "families.jsonl");
  const { prev: _q, ...e } = parseFamilyLines(readFileSync(famLater, "utf8")).filter((l) => l.family === "E").pop()!;
  appendFamilyLine(famLater, { ...e, gridFile: "research/v2/grid-9.json" });
  assert.match(setupRefusals(F_CALIBRATION, { ...at(later), git: fakeGit() }).join("\n"), /family E's line: .*grid-9\.json, not research\/v2\/grid-3\.json \(F's record says E placed no entry, so E's A28 calibration is not run\)/);
  assert.deepEqual(setupRefusals(B_CALIBRATION, { ...at(later), git: fakeGit() }), []);
  const other = refusalRoot();
  const famOther = path.join(other, "research", "v2", "families.jsonl");
  const all = parseFamilyLines(readFileSync(famOther, "utf8"));
  writeFileSync(famOther, "");
  for (const { prev: _r, ...l } of all) appendFamilyLine(famOther, l.family === "E" ? { ...l, realityCheck: { ...l.realityCheck, p: 0.04 } } : l);
  assert.deepEqual(eLineProblems(other), ["family E's grid-3 line has p 0.04, not 0.051440329218107: F's record says E placed no entry, so E's A28 calibration is not run"]);
  assert.match(setupRefusals(F_CALIBRATION, { ...at(other), git: fakeGit() }).join("\n"), /family E's grid-3 line has p 0\.04/);
  const none = refusalRoot();
  writeFileSync(path.join(none, "research", "v2", "families.jsonl"), "");
  assert.match(eLineProblems(none).join(), /has no line for family E/);
});

test("refusals: the family's latest line is not the one named, or the ledger's family trials are not the line's", () => {
  const famText = readFileSync(FAMILIES_FILE, "utf8");
  const famLines = famText.slice(0, -1).split("\n");
  const idx = (fam: string, grid: string) => famLines.findIndex((l) => JSON.parse(l).family === fam && JSON.parse(l).gridFile === grid);
  // Families file cut before B's grid-2 line: B's latest line is grid 1's. Cut before F's line: F has none.
  const root = refusalRoot();
  writeFileSync(path.join(root, "research", "v2", "families.jsonl"), `${famLines.slice(0, idx("B", "research/v2/grid-2.json")).join("\n")}\n`);
  assert.match(setupRefusals(B_CALIBRATION, { ...at(root), git: fakeGit() }).join("\n"), /family B's line: .*grid-1.json, not research\/v2\/grid-2.json/);
  assert.match(setupRefusals(F_CALIBRATION, { ...at(root), git: fakeGit() }).join("\n"), /has no line for family F/);
  // A later B line from another grid supersedes the named one.
  const root2 = refusalRoot();
  const { prev: _p, ...rest } = JSON.parse(famLines[idx("B", "research/v2/grid-2.json")]) as FamilyLine;
  appendFamilyLine(path.join(root2, "research", "v2", "families.jsonl"), { ...rest, gridFile: "research/v2/grid-4.json" });
  assert.match(setupRefusals(B_CALIBRATION, { ...at(root2), git: fakeGit() }).join("\n"), /family B's latest line is from research\/v2\/grid-4.json, not research\/v2\/grid-2.json/);
  assert.deepEqual(setupRefusals(F_CALIBRATION, { ...at(root2), git: fakeGit() }), [], "B's later line does not stop F");
  // The ledger cut before B's grid-2 trials: four B trials, not the line's six.
  const root3 = refusalRoot();
  const ledgerLines = readFileSync(path.join(REPO, "research", "v2", "trials.jsonl"), "utf8").slice(0, -1).split("\n");
  const cut = ledgerLines.findIndex((l) => JSON.parse(l).specHash === B_CALIBRATION.entries[1].specHash);
  assert.ok(cut > 0);
  writeFileSync(path.join(root3, "research", "v2", "trials.jsonl"), `${ledgerLines.slice(0, cut).join("\n")}\n`);
  assert.match(setupRefusals(B_CALIBRATION, { ...at(root3), git: fakeGit() }).join("\n"), /the ledger's family B trials are not its latest line's/);
  assert.match(setupRefusals(F_CALIBRATION, { ...at(root3), git: fakeGit() }).join("\n"), /the ledger's family F trials are not its latest line's/);
});

test("refusals once the panels are read: a trial's digest is not its panel's; the line's digest is not the panel's; a raw file is not a committed version, not one the line recorded, or another version", () => {
  const p9 = trialSpec({ family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 1, crossSectional: false });
  const p7 = trialSpec({ family: "B", panel: "P7", signal: "trend_12", event: "directional", h: 1, crossSectional: false });
  const trials = [
    { specHash: "a".repeat(64), spec: p9, quarantineDigest: "d9" },
    { specHash: "b".repeat(64), spec: p7, quarantineDigest: "d7" },
  ];
  const meta = { bytes: 1, retrievedAt: "2026-10-01T00:00:00.000Z", url: "https://example.org/x", licence: "terms" };
  const used: SourceHash[] = [
    { key: "osap/a.parquet", sha256: "1".repeat(64), ...meta },
    { key: "french/b.zip", sha256: "2".repeat(64), ...meta },
  ];
  const manifest = JSON.stringify({ entries: used.map((u) => ({ source: u.key.split("/")[0], name: u.key.split("/")[1], sha256: u.sha256, retrievedAt: u.retrievedAt, url: u.url, licence: u.licence })) });
  const git: Git = (args) => {
    if (args[0] === "show" && args[1] === "HEAD:research/v2/manifest.json") return manifest;
    throw new Error("not in HEAD");
  };
  // The line's manifest lists every file of its run: the panels read a subset.
  const line = { quarantineDigests: { P9: "d9", P7: "d7" }, manifest: [...used.map((u) => ({ key: u.key, sha256: u.sha256 })), { key: "fed/c.zip", sha256: "3".repeat(64) }] } as unknown as FamilyLine;
  const panels = { P9: { quarantineDigest: "d9" }, P7: { quarantineDigest: "d7" } };
  assert.deepEqual(panelRefusals({ line, trials, panels, used, git }), []);
  assert.match(panelRefusals({ line, trials, panels: { ...panels, P7: { quarantineDigest: "other" } }, used, git }).join("\n"), /trial bbbbbbbbbbbb was run under quarantine digest d7…, not P7's other/);
  assert.match(panelRefusals({ line: { ...line, quarantineDigests: { P9: "d9", P7: "x7" } }, trials, panels, used, git }).join("\n"), /records P7's quarantine digest x7/);
  assert.match(panelRefusals({ line, trials, panels: { P9: panels.P9 }, used, git }).join("\n"), /panel P7 is not loaded/);
  // A version not in the committed manifest (a new entry, or new terms for the same bytes, A11).
  const newer = [used[0], { ...used[1], sha256: "4".repeat(64) }];
  const r1 = panelRefusals({ line, trials, panels, used: newer, git }).join("\n");
  assert.match(r1, /not in the committed manifest \(french\/b.zip\)/);
  assert.match(r1, /french\/b.zip: the cached version 444444444444… is not the one the family line recorded \(222222222222…\)/);
  assert.match(panelRefusals({ line, trials, panels, used: [used[0], { ...used[1], licence: "new terms" }], git }).join("\n"), /not in the committed manifest/);
  const noLine = { ...line, manifest: line.manifest.filter((m) => m.key !== "osap/a.parquet") } as FamilyLine;
  assert.match(panelRefusals({ line: noLine, trials, panels, used, git }).join("\n"), /osap\/a.parquet is not among the raw files the family line recorded/);
  const none: Git = () => {
    throw new Error("not in HEAD");
  };
  assert.match(panelRefusals({ line, trials, panels, used, git: none }).join("\n"), /osap\/a.parquet, french\/b.zip/);
});

test("a worker runs only under its family's coordinator (the token in the lock beside its output, bound to the family) and only on the family's seeds", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-family-cal-worker-"));
  const other = mkdtempSync(path.join(tmpdir(), "v2-family-cal-worker-"));
  writeFileSync(path.join(dir, "coordinator.lock"), lockText(B_CALIBRATION, "tok"));
  const out = path.join(dir, "worker-0.jsonl");
  checkWorker(B_CALIBRATION, 2801, 2900, out, "tok");
  checkWorker(B_CALIBRATION, 3200, 3200, out, "tok");
  assert.throws(() => checkWorker(B_CALIBRATION, 2801, 2900, out, undefined), /only under family B's coordinator/);
  assert.throws(() => checkWorker(B_CALIBRATION, 2801, 2900, out, ""), /only under/);
  assert.throws(() => checkWorker(B_CALIBRATION, 2801, 2900, out, "other"), /only under/);
  assert.throws(() => checkWorker(F_CALIBRATION, 2001, 2100, out, "tok"), /only under family F's coordinator/, "B's lock does not admit an F worker");
  assert.throws(() => checkWorker(B_CALIBRATION, 2801, 2900, path.join(other, "w.jsonl"), "tok"), /only under/, "no lock in that directory");
  for (const [from, to] of [[2800, 2900], [3100, 3201], [2900, 2899], [0, 0], [1, 400], [2001, 2400], [2801.5, 2900], [NaN, 2900]]) {
    assert.throws(() => checkWorker(B_CALIBRATION, from, to, out, "tok"), /outside family B's 2801..3200/, `${from}..${to}`);
  }
  writeFileSync(path.join(other, "coordinator.lock"), lockText(F_CALIBRATION, "tok2"));
  checkWorker(F_CALIBRATION, 2001, 2400, path.join(other, "w.jsonl"), "tok2");
  assert.throws(() => checkWorker(F_CALIBRATION, 2401, 2401, path.join(other, "w.jsonl"), "tok2"), /outside family F's 2001..2400/, "A28's E diagnostic seeds are not F's");
  assert.equal(readFileSync(path.join(dir, "coordinator.lock"), "utf8"), "B|tok");
});

// ---------------------------------------------------------------------------
// A real run, end to end: a synthetic line in a temporary git repository
// ---------------------------------------------------------------------------

/** git in a temporary repository (never the lab's): no hooks, no signing, no GIT_* variable from the environment. */
function tempGit(root: string): Git {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
  return (args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
}

/** B's line in miniature (bPanels, B_GRID), computed once by runExploration, and a calibration that names it, with 2 replicates. */
const MINI = (async () => {
  const { root, line } = await explore(bPanels(), B_GRID, "B");
  const { hash } = latestFamilyLine(path.join(root, "research", "v2", "families.jsonl"), "B", "research/v2/grid-t.json");
  const rc = line.realityCheck;
  const cal: FamilyCalibration = {
    ...B_CALIBRATION,
    gridFile: "research/v2/grid-t.json",
    replicates: 2,
    line: { sha256: hash, trials: line.trials.length, p: rc.p!, draws: rc.draws, G: rc.G, stride: rc.stride, calendars: rc.calendars },
    entries: [{ position: 4, specHash: line.trials[1], what: "a synthetic entry" }],
  };
  return { base: root, cal };
})();

/**
 * A temporary git repository holding the miniature line's ledger, family lines
 * and grid, the rule files and (e)'s diagnostics, all committed. Its cache
 * root, cache-v2, is git-ignored (no .cache directory is touched); its
 * replicates are computed in this process, each job as a worker computes it,
 * under the coordinator's lock and token.
 */
async function calRepo(): Promise<{ root: string; git: Git; cal: FamilyCalibration; deps: CalibrationDeps & Required<Pick<CalibrationDeps, "cacheRoot" | "loadPanels" | "runReplicates">>; logs: string[] }> {
  const { base, cal } = await MINI;
  const root = mkdtempSync(path.join(tmpdir(), "v2-family-cal-run-"));
  const v2 = path.join(root, "research", "v2");
  mkdirSync(v2, { recursive: true });
  for (const f of ["trials.jsonl", "families.jsonl", "grid-t.json"]) cpSync(path.join(base, "research", "v2", f), path.join(v2, f));
  writeFileSync(path.join(v2, "PROTOCOL.md"), "# synthetic protocol\n");
  writeFileSync(path.join(v2, "holdout.json"), "{}\n");
  writeFileSync(path.join(v2, "a33-diagnostics.json"), "{}\n");
  mkdirSync(path.join(root, "lib", "v2"), { recursive: true });
  writeFileSync(path.join(root, "lib", "v2", "quarantine.ts"), "// synthetic\n");
  writeFileSync(path.join(root, ".gitignore"), "cache-v2/\n");
  const git = tempGit(root);
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "synthetic"]);
  const logs: string[] = [];
  const deps = {
    root,
    cacheRoot: path.join(root, "cache-v2"),
    git,
    workers: 2,
    loadPanels: async () => bPanels(),
    manifestHashes: () => [],
    runReplicates: async (jobs: readonly { from: number; to: number; file: string }[], ctx: Parameters<NonNullable<CalibrationDeps["runReplicates"]>>[1]) => {
      for (const j of jobs) {
        checkWorker(ctx.cal, j.from, j.to, j.file, ctx.token);
        writeReplicates(ctx, j);
      }
    },
    now,
    log: (l: string) => logs.push(l),
  };
  return { root, git, cal, deps, logs };
}

const refusal = (p: Promise<unknown>) => p.then(
  () => "ran",
  (e: Error) => e.message,
);

test("runFamilyCalibration end to end in a temporary git repository: the working directory, the replicates as workers compute them, the record written once; a second run refuses, and so does one after the record is removed, committed or not", async () => {
  const { root, git, cal, deps, logs } = await calRepo();
  const work = calibrationDir(cal, deps.cacheRoot);
  const { record, outFile, dir } = await runFamilyCalibration(cal, deps);
  assert.equal(dir, work);
  assert.equal(outFile, path.join(root, "research", "v2", "b-calibration.json"));
  // The record: seeds 2801 and 2802, each the replicate a worker computes, and the commit and protocol the run started from.
  const { trials } = familyTrials(cal, root);
  assert.deepEqual(
    record.replicates.map((r) => r.seed),
    [2801, 2802],
  );
  for (const r of record.replicates) assert.equal(r.familyP, replicate(cal, bPanels(), trials, r.seed).familyP);
  const head = git(["rev-parse", "HEAD"]).trim();
  assert.deepEqual(record.git, { head, clean: true, headAtEnd: head });
  assert.equal(record.protocolSha256, createHash("sha256").update(readFileSync(path.join(root, "research", "v2", "PROTOCOL.md"))).digest("hex"));
  assert.deepEqual(JSON.parse(readFileSync(outFile, "utf8")), JSON.parse(JSON.stringify(record)));
  assert.deepEqual(Object.keys(record.panels.P2.drift!).sort(), ["floored", "members", "positive", "readable"]);
  // The working directory stays, with the run's name, the lock and the workers' files; nothing staged is left.
  assert.deepEqual(readdirSync(work).sort(), [RUN_FILE, "coordinator.lock", "worker-0.jsonl", "worker-1.jsonl"]);
  assert.equal(JSON.parse(readFileSync(path.join(work, RUN_FILE), "utf8")).pid, process.pid);
  assert.deepEqual(
    readdirSync(path.join(root, "research", "v2")).filter((f) => f.includes(".tmp-")),
    [],
  );
  assert.match(logs.join("\n"), /2 workers write to cache-v2\/b-calibration/);
  assert.match(logs.join("\n"), /cache-v2\/b-calibration stays, so the step does not run again/);
  // A second run refuses: the record exists, and the working directory names the first run.
  let msg = await refusal(runFamilyCalibration(cal, deps));
  assert.match(msg, /^refusing to run the calibration:/);
  assert.match(msg, /research\/v2\/b-calibration\.json exists/);
  assert.ok(msg.includes(`cache-v2/b-calibration exists: a family B calibration started there (pid ${process.pid}, started `), msg);
  assert.ok(msg.includes(` at commit ${head}: `) && msg.includes("; a process with that pid is running)"), msg);
  // The uncommitted record removed (by hand, git stash -u or git clean -f): the working directory still refuses.
  rmSync(outFile);
  msg = await refusal(runFamilyCalibration(cal, deps));
  assert.doesNotMatch(msg, /b-calibration\.json exists/);
  assert.match(msg, /cache-v2\/b-calibration exists/);
  // Committed, then removed by a later commit, and the working directory removed too: git history still refuses.
  writeFileSync(outFile, `${JSON.stringify(record, null, 1)}\n`);
  git(["add", "research/v2/b-calibration.json"]);
  git(["commit", "-q", "-m", "the record"]);
  assert.match(await refusal(runFamilyCalibration(cal, deps)), /research\/v2\/b-calibration\.json is committed/);
  git(["rm", "-q", "research/v2/b-calibration.json"]);
  git(["commit", "-q", "-m", "remove the record"]);
  rmSync(work, { recursive: true });
  assert.deepEqual(setupRefusals(cal, { root, cacheRoot: deps.cacheRoot, git }), ["research/v2/b-calibration.json is in git history (it was committed and then removed: A33 (b)'s calibration runs once)"]);
  assert.match(await refusal(runFamilyCalibration(cal, deps)), /is in git history/);
  assert.ok(!existsSync(work), "a refused run makes no directory");
});

test("a real run refuses unless (e)'s diagnostics are committed and unchanged: changed, deleted, deleted from the index, or removed by a commit", async () => {
  const { root, git, cal, deps } = await calRepo();
  const diag = path.join(root, A33_DIAGNOSTICS);
  const refusals = () => setupRefusals(cal, { root, cacheRoot: deps.cacheRoot, git }).join("\n");
  assert.equal(refusals(), "");
  writeFileSync(diag, '{"edited":true}\n');
  assert.match(refusals(), /\( M research\/v2\/a33-diagnostics\.json\)/);
  rmSync(diag);
  assert.match(refusals(), /\( D research\/v2\/a33-diagnostics\.json\)/);
  git(["rm", "-q", "--cached", A33_DIAGNOSTICS]);
  assert.match(refusals(), /not committed: research\/v2\/a33-diagnostics\.json; D {2}research\/v2\/a33-diagnostics\.json/);
  git(["commit", "-q", "-m", "remove the diagnostics"]);
  assert.match(refusals(), /research\/v2\/a33-diagnostics\.json is not committed: A33's Stage 2 order runs \(e\)'s diagnostics first/);
  assert.match(await refusal(runFamilyCalibration(cal, deps)), /a33-diagnostics\.json is not committed/);
  assert.ok(!existsSync(calibrationDir(cal, deps.cacheRoot)));
});

test("a real run writes nothing if the rules or code changed while the replicates ran; HEAD may move if they did not, and the record names both commits", async () => {
  // A rule changed in the working tree.
  const a = await calRepo();
  const edited = runFamilyCalibration(a.cal, {
    ...a.deps,
    runReplicates: async (jobs, ctx) => {
      await a.deps.runReplicates(jobs, ctx);
      writeFileSync(path.join(a.root, "research", "v2", "PROTOCOL.md"), "# edited\n");
    },
  });
  assert.equal(await refusal(edited), "refusing to run the calibration:\n  the rules or the code changed while the replicates ran ( M research/v2/PROTOCOL.md; research/v2/PROTOCOL.md's SHA-256 is not the one the run started with); nothing was written, and the replicates stay in cache-v2/b-calibration");
  assert.ok(!existsSync(path.join(a.root, a.cal.outFile)));
  assert.ok(existsSync(path.join(calibrationDir(a.cal, a.deps.cacheRoot), "worker-1.jsonl")));
  // A rule changed by a commit: HEAD moved, and the diff names the file.
  const b = await calRepo();
  const committed = runFamilyCalibration(b.cal, {
    ...b.deps,
    runReplicates: async (jobs, ctx) => {
      await b.deps.runReplicates(jobs, ctx);
      writeFileSync(path.join(b.root, "research", "v2", "holdout.json"), '{"x":1}\n');
      b.git(["commit", "-q", "-am", "edit a rule"]);
    },
  });
  assert.match(await refusal(committed), /research\/v2\/holdout\.json differs between [0-9a-f]{12} and [0-9a-f]{12}\); nothing was written/);
  assert.ok(!existsSync(path.join(b.root, b.cal.outFile)));
  // An unrelated commit (a write-up) while the replicates ran: the record is written and names both commits.
  const c = await calRepo();
  const start = c.git(["rev-parse", "HEAD"]).trim();
  const { record } = await runFamilyCalibration(c.cal, {
    ...c.deps,
    runReplicates: async (jobs, ctx) => {
      await c.deps.runReplicates(jobs, ctx);
      writeFileSync(path.join(c.root, "notes.md"), "a write-up\n");
      c.git(["add", "notes.md"]);
      c.git(["commit", "-q", "-m", "notes"]);
    },
  });
  const end = c.git(["rev-parse", "HEAD"]).trim();
  assert.notEqual(start, end);
  assert.deepEqual(record.git, { head: start, clean: true, headAtEnd: end });
});

test("the run starts from the commit it found before any panel was read: a rule, the code or the protocol changed while the panels loaded, committed or not, stops it before its working directory; an unrelated commit then does not, and the record and coordinator.json name that commit", async () => {
  /** A run whose panel load changes the tree: refused, with no replicate, no working directory and no record. */
  const changedWhileLoading = async (t: Awaited<ReturnType<typeof calRepo>>, change: () => void): Promise<string> => {
    let computed = 0;
    const msg = await refusal(
      runFamilyCalibration(t.cal, {
        ...t.deps,
        loadPanels: async (trials) => {
          change();
          return t.deps.loadPanels(trials);
        },
        runReplicates: async () => {
          computed++;
        },
      }),
    );
    assert.equal(computed, 0, "no replicate");
    assert.ok(!existsSync(calibrationDir(t.cal, t.deps.cacheRoot)), "no working directory");
    assert.ok(!existsSync(path.join(t.root, t.cal.outFile)), "no record");
    return msg;
  };
  const head = (t: Awaited<ReturnType<typeof calRepo>>) => t.git(["rev-parse", "HEAD"]).trim();
  // A rule changed by a commit: the tree is clean at the new HEAD, but the run (and the code it loaded) began at the old one.
  const a = await calRepo();
  const startA = head(a);
  const rule = await changedWhileLoading(a, () => {
    writeFileSync(path.join(a.root, "research", "v2", "holdout.json"), '{"x":1}\n');
    a.git(["commit", "-q", "-am", "edit a rule"]);
  });
  assert.equal(rule, `refusing to run the calibration:\n  the tree changed while the panels loaded (research/v2/holdout.json differs between ${startA.slice(0, 12)} and ${head(a).slice(0, 12)}); nothing was written, and no working directory was made`);
  // The lab's code changed by a commit: the workers, spawned next, would load it.
  const b = await calRepo();
  const startB = head(b);
  const code = await changedWhileLoading(b, () => {
    mkdirSync(path.join(b.root, "scripts", "v2"), { recursive: true });
    writeFileSync(path.join(b.root, "scripts", "v2", "extra.ts"), "export const x = 1;\n");
    b.git(["add", "scripts/v2/extra.ts"]);
    b.git(["commit", "-q", "-m", "edit the code"]);
  });
  assert.equal(code, `refusing to run the calibration:\n  the tree changed while the panels loaded (scripts/v2/extra.ts differs between ${startB.slice(0, 12)} and ${head(b).slice(0, 12)}); nothing was written, and no working directory was made`);
  // The lab's code changed and not committed.
  const e = await calRepo();
  const untracked = await changedWhileLoading(e, () => {
    mkdirSync(path.join(e.root, "scripts", "v2"), { recursive: true });
    writeFileSync(path.join(e.root, "scripts", "v2", "extra.ts"), "export const x = 1;\n");
  });
  assert.equal(untracked, "refusing to run the calibration:\n  the tree changed while the panels loaded (?? scripts/v2/extra.ts); nothing was written, and no working directory was made");
  // The protocol edited and not committed.
  const c = await calRepo();
  const protocol = await changedWhileLoading(c, () => writeFileSync(path.join(c.root, "research", "v2", "PROTOCOL.md"), "# edited\n"));
  assert.equal(protocol, "refusing to run the calibration:\n  the tree changed while the panels loaded ( M research/v2/PROTOCOL.md; research/v2/PROTOCOL.md's SHA-256 is not the one the run started with); nothing was written, and no working directory was made");
  // An unrelated commit (a write-up) while the panels loaded: the run goes on and names the commit it started from.
  const d = await calRepo();
  const start = head(d);
  const { record, dir } = await runFamilyCalibration(d.cal, {
    ...d.deps,
    loadPanels: async (trials) => {
      writeFileSync(path.join(d.root, "notes.md"), "a write-up\n");
      d.git(["add", "notes.md"]);
      d.git(["commit", "-q", "-m", "notes"]);
      return d.deps.loadPanels(trials);
    },
  });
  const end = head(d);
  assert.notEqual(start, end);
  assert.deepEqual(record.git, { head: start, clean: true, headAtEnd: end });
  assert.equal(JSON.parse(readFileSync(path.join(dir, RUN_FILE), "utf8")).head, start);
  assert.equal(record.protocolSha256, createHash("sha256").update(readFileSync(path.join(d.root, "research", "v2", "PROTOCOL.md"))).digest("hex"));
});

test("--time reports the code changed by a commit while its panels loaded as a real run's refusal (status 2), against its own start; an unrelated commit is no refusal, and a start that is not clean is reported once; it writes nothing and makes no directory", async () => {
  // The lab's code changed by a commit while --time's panels loaded.
  const t = await calRepo();
  const start = t.git(["rev-parse", "HEAD"]).trim();
  const timed = await timeFamilyCalibration(t.cal, {
    ...t.deps,
    loadPanels: async (trials) => {
      mkdirSync(path.join(t.root, "scripts", "v2"), { recursive: true });
      writeFileSync(path.join(t.root, "scripts", "v2", "extra.ts"), "export const x = 1;\n");
      t.git(["add", "scripts/v2/extra.ts"]);
      t.git(["commit", "-q", "-m", "edit the code"]);
      return t.deps.loadPanels(trials);
    },
  });
  const end = t.git(["rev-parse", "HEAD"]).trim();
  const why = `the tree changed while the panels loaded (scripts/v2/extra.ts differs between ${start.slice(0, 12)} and ${end.slice(0, 12)})`;
  assert.deepEqual([timed.refusals, timed.shapeProblem, timed.status], [[why], null, 2]);
  assert.ok(t.logs.includes(`a real run would be REFUSED now:\n  ${why}`), t.logs.join("\n"));
  assert.ok(!existsSync(t.deps.cacheRoot), "no working directory, no cache root");
  assert.ok(!existsSync(path.join(t.root, t.cal.outFile)));
  // An unrelated commit while its panels loaded: no refusal, as for a real run.
  const u = await calRepo();
  const quiet = await timeFamilyCalibration(u.cal, {
    ...u.deps,
    loadPanels: async (trials) => {
      writeFileSync(path.join(u.root, "notes.md"), "a write-up\n");
      u.git(["add", "notes.md"]);
      u.git(["commit", "-q", "-m", "notes"]);
      return u.deps.loadPanels(trials);
    },
  });
  assert.deepEqual([quiet.refusals, quiet.status], [[], 0]);
  assert.ok(u.logs.includes("a real run would not be refused now"));
  // A start that is not clean is refused once, before the panels, and not again as a change while they loaded.
  const d = await calRepo();
  writeFileSync(path.join(d.root, "research", "v2", "holdout.json"), '{"x":1}\n');
  const dirty = await timeFamilyCalibration(d.cal, d.deps);
  assert.deepEqual(dirty.refusals, ["the rules, (e)'s diagnostics, the ledger, the family lines, the grid and the lab's code must be committed and unchanged from HEAD ( M research/v2/holdout.json)"]);
  assert.equal(dirty.status, 2);
});

test("a real run binds the code it loaded through its launch: started without scripts/v2/launch.ts, with HEAD moved since the launcher read it, a change under the paths a run binds then, or git unreadable, it refuses before any panel is read, after the setup's refusals; --time reports each (status 2); a launch that found the start's commit runs", async () => {
  type Repo = Awaited<ReturnType<typeof calRepo>>;
  const headOf = (t: Repo) => t.git(["rev-parse", "HEAD"]).trim();
  const found = (t: Repo, o: Partial<Launch> = {}): Launch => ({ head: headOf(t), status: [], error: null, ...o });
  /** A real run with this launch: refused before any panel is read, with no working directory and no record. */
  const refusedBefore = async (t: Repo, launch: Launch | null): Promise<string> => {
    let read = 0;
    const msg = await refusal(
      runFamilyCalibration(t.cal, {
        ...t.deps,
        launch,
        loadPanels: async (trials) => {
          read++;
          return t.deps.loadPanels(trials);
        },
      }),
    );
    assert.equal(read, 0, "no panel was read");
    assert.ok(!existsSync(calibrationDir(t.cal, t.deps.cacheRoot)), "no working directory");
    assert.ok(!existsSync(path.join(t.root, t.cal.outFile)), "no record");
    return msg;
  };
  const NOT_LAUNCHED = "it was not started through scripts/v2/launch.ts, which reads HEAD before node loads the lab's code (start it with npm run v2:family-calibrate -- --family B|F)";
  const other = "f".repeat(40);
  const t = await calRepo();
  const head = headOf(t);
  const moved = `HEAD moved while the lab's code loaded (the launcher found ${other}, the run started from ${head})`;
  assert.equal(await refusedBefore(t, null), `refusing to run the calibration:\n  ${NOT_LAUNCHED}`);
  assert.equal(await refusedBefore(t, found(t, { head: other })), `refusing to run the calibration:\n  ${moved}`);
  assert.equal(
    await refusedBefore(t, found(t, { status: [" M scripts/v2/family-calibrate.ts", "?? research/v2/notes.md"] })),
    "refusing to run the calibration:\n  lib, scripts or research/v2 had a change or an untracked file when the run was launched ( M scripts/v2/family-calibrate.ts; ?? research/v2/notes.md)",
  );
  assert.equal(await refusedBefore(t, { head: null, status: [], error: "fatal: not a git repository" }), "refusing to run the calibration:\n  the launcher could not read HEAD and the status (fatal: not a git repository)");
  // After the setup's own refusals.
  writeFileSync(path.join(t.root, "research", "v2", "holdout.json"), '{"x":1}\n');
  assert.equal(
    await refusedBefore(t, found(t, { head: other })),
    `refusing to run the calibration:\n  the rules, (e)'s diagnostics, the ledger, the family lines, the grid and the lab's code must be committed and unchanged from HEAD ( M research/v2/holdout.json)\n  ${moved}`,
  );
  // --time reports each as a real run's refusal, with status 2, and a launch that found the start's commit as none.
  const u = await calRepo();
  const notLaunched = await timeFamilyCalibration(u.cal, { ...u.deps, launch: null });
  assert.deepEqual([notLaunched.refusals, notLaunched.status], [[NOT_LAUNCHED], 2]);
  const movedTime = await timeFamilyCalibration(u.cal, { ...u.deps, launch: found(u, { head: other }) });
  assert.deepEqual([movedTime.refusals, movedTime.status], [[`HEAD moved while the lab's code loaded (the launcher found ${other}, the run started from ${headOf(u)})`], 2]);
  assert.ok(u.logs.includes(`a real run would be REFUSED now:\n  HEAD moved while the lab's code loaded (the launcher found ${other}, the run started from ${headOf(u)})`), u.logs.join("\n"));
  const quiet = await timeFamilyCalibration(u.cal, { ...u.deps, launch: found(u) });
  assert.deepEqual([quiet.refusals, quiet.status], [[], 0]);
  assert.ok(!existsSync(u.deps.cacheRoot), "--time makes no directory");
  // A launch that found the start's commit, with nothing changed: the run goes on, and the record names that commit.
  const d = await calRepo();
  const { record } = await runFamilyCalibration(d.cal, { ...d.deps, launch: found(d) });
  assert.deepEqual(record.git, { head: headOf(d), clean: true, headAtEnd: headOf(d) });
});

test("a worker binds the code it loaded to its coordinator's start: the start passed (a commit and the protocol's SHA-256) must name the rules, the code and the protocol as the worker finds them; an unrelated commit is no change; without a start the worker does not run", async () => {
  assert.equal(calibrate.START_ENV, "V2_FAMILY_CALIBRATION_START");
  const t = await calRepo();
  const head = t.git(["rev-parse", "HEAD"]).trim();
  const sha = createHash("sha256").update(readFileSync(path.join(t.root, "research", "v2", "PROTOCOL.md"))).digest("hex");
  assert.equal(calibrate.startText({ head, protocolSha256: sha }), `${head} ${sha}`);
  const env = { V2_FAMILY_CALIBRATION_START: `${head} ${sha}` };
  const check = (o: { env?: Record<string, string | undefined> } = {}) => () => calibrate.workerStartCheck(t.cal, 2801, 2802, { env, git: t.git, root: t.root, ...o });
  check()();
  // No start passed, or not a start.
  for (const e of [{}, { V2_FAMILY_CALIBRATION_START: "" }, { V2_FAMILY_CALIBRATION_START: head }, { V2_FAMILY_CALIBRATION_START: `${head}  ${sha}` }, { V2_FAMILY_CALIBRATION_START: `${head.slice(1)} ${sha}` }, { V2_FAMILY_CALIBRATION_START: `${head} ${sha.toUpperCase()}` }]) {
    assert.throws(check({ env: e }), /^Error: calibrate: worker 2801-2802: V2_FAMILY_CALIBRATION_START does not name its coordinator's start; a worker runs only under its coordinator$/, JSON.stringify(e));
  }
  // An unrelated commit (a write-up): no change, as for the coordinator.
  writeFileSync(path.join(t.root, "notes.md"), "a write-up\n");
  t.git(["add", "notes.md"]);
  t.git(["commit", "-q", "-m", "notes"]);
  check()();
  // The code changed and not committed: the worker may have loaded it.
  mkdirSync(path.join(t.root, "scripts", "v2"), { recursive: true });
  writeFileSync(path.join(t.root, "scripts", "v2", "extra.ts"), "export const x = 1;\n");
  assert.throws(check(), /^Error: calibrate: worker 2801-2802: the rules, the code or the protocol are not its coordinator's start \(\?\? scripts\/v2\/extra\.ts\); stopping$/);
  // Committed: it differs from the start's commit.
  t.git(["add", "scripts/v2/extra.ts"]);
  t.git(["commit", "-q", "-m", "edit the code"]);
  const later = t.git(["rev-parse", "HEAD"]).trim();
  assert.throws(check(), new RegExp(`^Error: calibrate: worker 2801-2802: the rules, the code or the protocol are not its coordinator's start \\(scripts/v2/extra\\.ts differs between ${head.slice(0, 12)} and ${later.slice(0, 12)}\\); stopping$`));
  // The protocol's SHA-256 is not the start's.
  const p = await calRepo();
  const pHead = p.git(["rev-parse", "HEAD"]).trim();
  assert.throws(
    () => calibrate.workerStartCheck(p.cal, 1, 2, { env: { V2_FAMILY_CALIBRATION_START: `${pHead} ${"0".repeat(64)}` }, git: p.git, root: p.root }),
    /^Error: calibrate: worker 1-2: the rules, the code or the protocol are not its coordinator's start \(research\/v2\/PROTOCOL\.md's SHA-256 is not the one the run started with\); stopping$/,
  );
});

test("git history shows a record committed and then removed on a side branch that was later merged (git log's default simplification would not)", () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-family-cal-history-"));
  const git = tempGit(root);
  git(["init", "-q"]);
  writeFileSync(path.join(root, "README.md"), "base\n");
  git(["add", "README.md"]);
  git(["commit", "-q", "-m", "base"]);
  // The record committed and removed on a side branch; another commit on the first branch; then a merge, whose tree is
  // the same as both its parents' for the record's path (it is TREESAME to each).
  git(["checkout", "-q", "-b", "side"]);
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  writeFileSync(path.join(root, B_CALIBRATION.outFile), "{}\n");
  git(["add", B_CALIBRATION.outFile]);
  git(["commit", "-q", "-m", "the record"]);
  git(["rm", "-q", B_CALIBRATION.outFile]);
  git(["commit", "-q", "-m", "remove the record"]);
  git(["checkout", "-q", "-"]);
  writeFileSync(path.join(root, "README.md"), "base\nmore\n");
  git(["commit", "-q", "-am", "more"]);
  git(["merge", "-q", "--no-ff", "-m", "merge side", "side"]);
  assert.equal(git(["log", "-1", "--format=%H", "--", B_CALIBRATION.outFile]).trim(), "", "the default simplification follows only a parent the merge is TREESAME to (here the first), so it never reaches the side branch");
  assert.equal(inHistory(B_CALIBRATION.outFile, git), true);
  assert.equal(historyProblem(B_CALIBRATION.outFile, git, "it was committed"), "research/v2/b-calibration.json is in git history (it was committed)");
  assert.equal(inHistory(F_CALIBRATION.outFile, git), false);
  assert.equal(historyProblem(F_CALIBRATION.outFile, git, "it was committed"), null);
});

test("one coordinator per family: a working directory that appears after the checks (another coordinator) stops the run before any replicate; --time makes none, writes nothing and reports the refusals", async () => {
  const { root, cal, deps } = await calRepo();
  const work = calibrationDir(cal, deps.cacheRoot);
  let computed = 0;
  const raced = runFamilyCalibration(cal, {
    ...deps,
    // Another coordinator makes the directory while this one loads its panels.
    loadPanels: async (t) => {
      mkdirSync(work, { recursive: true });
      writeFileSync(path.join(work, RUN_FILE), JSON.stringify({ family: "B", pid: 999999999, startedAt: "2026-12-23T00:00:00.000Z", head: "abc1234", argv: ["family-calibrate.ts", "--family", "B"] }));
      return deps.loadPanels(t);
    },
    runReplicates: async () => {
      computed++;
    },
  });
  assert.equal(await refusal(raced), "refusing to run the calibration:\n  cache-v2/b-calibration appeared after the checks: another family B calibration started (pid 999999999, started 2026-12-23T00:00:00.000Z at commit abc1234: family-calibrate.ts --family B; no process has that pid now)");
  assert.equal(computed, 0);
  assert.deepEqual(readdirSync(work), [RUN_FILE], "the other coordinator's directory is left as it was");
  assert.ok(!existsSync(path.join(root, cal.outFile)));
  // --time on a fresh repository: it reports, computes seed 0 and leaves nothing behind.
  const t = await calRepo();
  const timed = await timeFamilyCalibration(t.cal, t.deps);
  assert.deepEqual([timed.refusals, timed.shapeProblem, timed.status], [[], null, 0]);
  assert.ok(!existsSync(t.deps.cacheRoot), "no working directory, no cache root");
  assert.ok(!existsSync(path.join(t.root, t.cal.outFile)));
  const out = t.logs.join("\n");
  assert.match(out, /a real run would not be refused now/);
  assert.match(out, /TIMING ONLY \(seed 0, not a calibration replicate; its p is not shown\)/);
  assert.doesNotMatch(out, /familyP|family p|\bp \d/);
  // ... and reports what a real run would refuse, without enforcing it.
  mkdirSync(calibrationDir(t.cal, t.deps.cacheRoot), { recursive: true });
  const refused = await timeFamilyCalibration(t.cal, t.deps);
  assert.match(refused.refusals.join("\n"), /^cache-v2\/b-calibration exists/m);
  assert.equal(refused.status, 2, "--time exits 2 on a preview of refusals");
  assert.deepEqual(readdirSync(calibrationDir(t.cal, t.deps.cacheRoot)), []);
});

test("the jobs split the seeds; a job's replicates stop at the check before each (a worker's: its coordinator is gone), keeping the lines written; the worker checks its coordinator at once and before each replicate, and the coordinator stops its workers on SIGINT, SIGTERM and SIGHUP", async () => {
  assert.deepEqual(
    calibrationJobs(B_CALIBRATION, 4, "d").map((j) => [j.from, j.to, j.file]),
    [
      [2801, 2900, path.join("d", "worker-0.jsonl")],
      [2901, 3000, path.join("d", "worker-1.jsonl")],
      [3001, 3100, path.join("d", "worker-2.jsonl")],
      [3101, 3200, path.join("d", "worker-3.jsonl")],
    ],
  );
  assert.deepEqual(
    calibrationJobs({ firstSeed: 2001, replicates: 2 }, 3, "d").map((j) => [j.from, j.to]),
    [
      [2001, 2001],
      [2002, 2002],
    ],
  );
  assert.equal(calibrationJobs(F_CALIBRATION, 16, "d").length, 16);
  const { root, cal, deps } = await calRepo();
  const ft = familyTrials(cal, root);
  const panels = bPanels();
  const ctx = { cal, panels, trials: ft.trials, inputs: nullInputs(cal, panels, usedPanels(ft.trials)), line: ft.line! };
  const file = path.join(mkdtempSync(path.join(tmpdir(), "v2-family-cal-job-")), "worker-0.jsonl");
  assert.throws(
    () =>
      writeReplicates(
        ctx,
        { from: 2801, to: 2802 + 0, file },
        {
          beforeEach: (seed) => {
            if (seed === 2802) throw new Error("its coordinator is gone");
          },
        },
      ),
    /its coordinator is gone/,
  );
  assert.deepEqual(
    readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((l) => (JSON.parse(l) as Replicate).seed),
    [2801],
  );
  assert.ok(deps.workers === 2);
  const src = readFileSync(path.join(HERE, "family-calibrate.ts"), "utf8");
  const worker = src.slice(src.indexOf("async function worker("), src.indexOf("function runWorker("));
  // The coordinator's check: made at once, before the worker reads anything, and before each replicate, beside the token's.
  assert.match(worker, /checkWorker\(cal, from, to, outFile, token\);\n(?:\s*\/\/[^\n]*\n)*\s+const coordinatorThere = coordinatorCheck\(from, to\);\n\s+coordinatorThere\(\);\n(?:\s*\/\/[^\n]*\n)*\s+workerStartCheck\(cal, from, to\);\n\s+const ft = familyTrials\(cal\);/);
  assert.match(worker, /beforeEach: \(\) => \{\n\s+coordinatorThere\(\);\n\s+checkWorker\(cal, from, to, outFile, token\);/);
  assert.doesNotMatch(worker, /process\.ppid/);
  // The coordinator passes its pid to each worker, beside the token.
  const runWorker = src.slice(src.indexOf("function runWorker("), src.indexOf("const STOP_SIGNALS"));
  assert.match(runWorker, /env: \{ \.\.\.process\.env, \[TOKEN_ENV\]: token, \[COORDINATOR_ENV\]: String\(process\.pid\), \[START_ENV\]: start \}/);
  // The coordinator passes its start to the workers it spawns (never another).
  assert.match(src, /spawnWorkers\(js, \{ cal, token, dir: repoRel\(dir\), start: \{ head: start\.head!, protocolSha256 \} \}\)/);
  assert.match(src, /const STOP_SIGNALS = \["SIGINT", "SIGTERM", "SIGHUP"\] as const;/);
  const spawnWorkers = src.slice(src.indexOf("async function spawnWorkers("), src.indexOf("function printInputs("));
  assert.match(spawnWorkers, /for \(const s of STOP_SIGNALS\) process\.on\(s, onSignal\);/);
  assert.match(spawnWorkers, /for \(const s of STOP_SIGNALS\) process\.off\(s, onSignal\);/);
  assert.match(spawnWorkers, /c\.kill\("SIGTERM"\)/);
  // The CLI runs through runFamilyCalibration and timeFamilyCalibration only, with no option for the replicates' count; npm runs it.
  // Its exit status: --time's (0, or 2 when it reports a refusal or a replicate whose shape is not the line's), 0 after a
  // real run or a worker's seeds, and 1 on an error, a real run's refusal included.
  const main = src.slice(src.indexOf("export async function cli("));
  assert.doesNotMatch(src, /async function main\(/);
  assert.match(main, /await worker\(cal, Number\(rest\[1\]\), Number\(rest\[2\]\), rest\[3\]\);\n\s+return 0;/);
  assert.match(main, /if \(time\) return \(await timeFamilyCalibration\(cal, \{ workers, launch \}\)\)\.status;\n\s+await runFamilyCalibration\(cal, \{ workers, launch \}\);\n\s+return 0;\n\}/);
  // Started with node directly (a worker, or a run that then refuses), its launch is null.
  assert.match(main, /\n {2}cli\(process\.argv\.slice\(2\), null\)\n {4}\.then\(\(status\) => \{\n {6}process\.exitCode = status;\n {4}\}\)\n {4}\.catch\(\(error\) => \{\n {6}console\.error\(error instanceof Error \? error\.message : error\);\n {6}process\.exit\(1\);\n {4}\}\);\n\}\n$/);
  const timeSrc = src.slice(src.indexOf("export async function timeFamilyCalibration("), src.indexOf("// CLI"));
  assert.match(timeSrc, /return \{ seconds: r\.seconds, refusals, shapeProblem, status: timeStatus\(\{ refusals, shapeProblem \}\) \};\n\}/);
  // The rule itself: here alone for a shape that is not the line's, since on these fixtures every replicate keeps the
  // line's shape (the refusals' no-go is end to end above).
  assert.equal(calibrate.timeStatus({ refusals: [], shapeProblem: null }), 0);
  assert.equal(calibrate.timeStatus({ refusals: ["research/v2/b-calibration.json exists (A33 (b): it is written once)"], shapeProblem: null }), 2);
  assert.equal(calibrate.timeStatus({ refusals: [], shapeProblem: "calibrate: replicate 0 has 700 draws, G 14 and calendars [], not the family line's (739 draws, G 14, [])" }), 2);
  assert.doesNotMatch(main, /replicates:|--replicates/);
  assert.match(src, /^\/\/ \(default 4\)\. npm runs this file through scripts\/v2\/launch\.ts \(the -- passes\n\/\/ the arguments\), which reads HEAD before node loads this file's code; a real\n\/\/ run started without it refuses, and --time reports that as a refusal\.$/m);
  assert.doesNotMatch(src, /No npm script runs this file/);
  assert.equal(JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8")).scripts["v2:family-calibrate"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/family-calibrate.ts");
});

test("a worker's check of its coordinator: the pid the coordinator passes must be the worker's parent, at once (a coordinator gone before the worker started) and at each later check; a worker without that pid does not run", () => {
  const ENV = "V2_FAMILY_CALIBRATION_COORDINATOR";
  assert.equal(calibrate.COORDINATOR_ENV, ENV);
  let ppid = 4242;
  const there = calibrate.coordinatorCheck(2801, 2900, { [ENV]: "4242" }, () => ppid);
  there();
  ppid = 1;
  assert.throws(there, /^Error: calibrate: worker 2801-2900: its coordinator \(pid 4242\) is gone; stopping$/);
  // Gone before the worker started: its parent is already another process at its first check.
  assert.throws(calibrate.coordinatorCheck(2801, 2900, { [ENV]: "4242" }, () => 1), /^Error: calibrate: worker 2801-2900: its coordinator \(pid 4242\) is gone; stopping$/);
  // No pid passed, or not a pid: the worker refuses before anything.
  for (const env of [{}, { [ENV]: "" }, { [ENV]: "x" }, { [ENV]: "0" }, { [ENV]: "-3" }, { [ENV]: "1.5" }, { [ENV]: " 42" }, { [ENV]: "042" }]) {
    assert.throws(() => calibrate.coordinatorCheck(3001, 3100, env, () => 42), /^Error: calibrate: worker 3001-3100: V2_FAMILY_CALIBRATION_COORDINATOR does not name its coordinator's pid; a worker runs only under its coordinator$/, JSON.stringify(env));
  }
});

/** Whether a process runs: it exists and is not a zombie (exited, not yet reaped). */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

async function until(what: string, ok: () => boolean, ms = 20000): Promise<void> {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("in real processes: each worker's parent is its coordinator, which passes its own pid and its start (never inherited ones); SIGTERM to the coordinator stops its workers and it exits with 143; a coordinator killed alone (SIGKILL) leaves workers that stop at their next check; a worker whose coordinator was gone before it started stops at once", async () => {
  const ENV = "V2_FAMILY_CALIBRATION_COORDINATOR";
  const START = "V2_FAMILY_CALIBRATION_START";
  // The start the coordinator passes (a commit and the protocol's SHA-256; the stand-in worker only reports it).
  const start = { head: "a".repeat(40), protocolSha256: "b".repeat(64) };
  const dir = mkdtempSync(path.join(tmpdir(), "v2-family-cal-signals-"));
  const lib = JSON.stringify(pathToFileURL(path.join(HERE, "family-calibrate.ts")).href);
  // A stand-in for the worker: the real one's check of its coordinator, every 20 ms instead of before each replicate.
  const workerScript = path.join(dir, "worker.mjs");
  writeFileSync(
    workerScript,
    `import { writeFileSync } from "node:fs";
import { COORDINATOR_ENV, START_ENV, coordinatorCheck } from ${lib};
const [from, to, out] = process.argv.slice(-3);
const there = coordinatorCheck(Number(from), Number(to));
const check = () => {
  try {
    there();
  } catch (e) {
    console.error(e.message);
    process.exit(3);
  }
};
check();
writeFileSync(out, JSON.stringify({ pid: process.pid, ppid: process.ppid, coordinator: process.env[COORDINATOR_ENV] ?? null, start: process.env[START_ENV] ?? null }));
setInterval(check, 20);
`,
  );
  // The coordinator's own spawnWorkers, with the stand-in as the workers' script: two jobs of one seed each.
  const coordinatorScript = path.join(dir, "coordinator.mjs");
  writeFileSync(
    coordinatorScript,
    `import { B_CALIBRATION, spawnWorkers } from ${lib};
const [wd, script] = process.argv.slice(2);
await spawnWorkers([2801, 2802].map((s, i) => ({ from: s, to: s, file: wd + "/w" + i })), { cal: B_CALIBRATION, token: "t", dir: "cache-v2/b-calibration", start: ${JSON.stringify(start)}, script });
`,
  );
  const started: ChildProcess[] = [];
  // The workers' pids until each is seen stopped (a pid seen stopped may be another process's later).
  const live = new Set<number>();
  const node = (args: string[], env: NodeJS.ProcessEnv = process.env) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", ...args], { stdio: ["ignore", "pipe", "pipe"], env });
    started.push(child);
    let err = "";
    child.stdout!.resume();
    child.stderr!.setEncoding("utf8").on("data", (d: string) => (err += d));
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
    // Closed once every process that holds its output (its workers inherit it) has exited.
    const closed = new Promise<void>((resolve) => child.on("close", () => resolve()));
    return { child, exited, closed, stderr: () => err };
  };
  type Ready = { pid: number; ppid: number; coordinator: string | null; start: string | null };
  const coordinator = async (name: string) => {
    const wd = path.join(dir, name);
    mkdirSync(wd);
    // The coordinator's own environment names another pid and another start: the ones it passes its workers are its own.
    const c = node([coordinatorScript, wd, workerScript], { ...process.env, [ENV]: "1", [START]: `${"c".repeat(40)} ${"d".repeat(64)}` });
    const ready = () =>
      [0, 1].map((i) => {
        try {
          return JSON.parse(readFileSync(path.join(wd, `w${i}`), "utf8")) as Ready;
        } catch {
          return null;
        }
      });
    await until("the workers to start", () => c.child.exitCode !== null || c.child.signalCode !== null || ready().every(Boolean));
    assert.equal(c.child.exitCode, null, c.stderr());
    const workers = ready() as Ready[];
    for (const w of workers) live.add(w.pid);
    // Each worker's parent is the coordinator, which passed it its pid and its start.
    for (const w of workers) assert.deepEqual([w.ppid, w.coordinator, w.start], [c.child.pid, String(c.child.pid), `${start.head} ${start.protocolSha256}`]);
    return { ...c, workers };
  };
  try {
    // SIGTERM to the coordinator: it stops its workers, says so and exits with 128 + 15.
    const term = await coordinator("term");
    term.child.kill("SIGTERM");
    assert.deepEqual(await term.exited, { code: 143, signal: null });
    await until("the workers to stop", () => term.workers.every((w) => !running(w.pid)));
    for (const w of term.workers) live.delete(w.pid);
    await term.closed;
    assert.equal(term.stderr(), "calibrate: SIGTERM: the workers were stopped; cache-v2/b-calibration keeps what they wrote, and a second run refuses while it exists\n");
    // SIGKILL to the coordinator alone: no handler runs; each worker sees that its coordinator is gone at its next check.
    const kill = await coordinator("kill");
    kill.child.kill("SIGKILL");
    assert.deepEqual(await kill.exited, { code: null, signal: "SIGKILL" });
    await until("the workers to stop", () => kill.workers.every((w) => !running(w.pid)));
    for (const w of kill.workers) live.delete(w.pid);
    await kill.closed;
    assert.deepEqual(
      kill.stderr().trim().split("\n").sort(),
      ["2801-2801", "2802-2802"].map((w) => `calibrate: worker ${w}: its coordinator (pid ${kill.child.pid}) is gone; stopping`),
    );
    // A worker that starts after its coordinator is gone (its parent is then another process): it stops before anything.
    const out = path.join(dir, "late");
    const late = node([workerScript, "--family", "B", "--worker", "2803", "2803", out], { ...process.env, [ENV]: String(kill.child.pid) });
    assert.deepEqual(await late.exited, { code: 3, signal: null });
    await late.closed;
    assert.equal(late.stderr(), `calibrate: worker 2803-2803: its coordinator (pid ${kill.child.pid}) is gone; stopping\n`);
    assert.ok(!existsSync(out));
  } finally {
    // Nothing this test started outlives it: its processes, and the workers not seen stopped that still run its worker script.
    for (const c of started) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
    for (const pid of live) {
      let cmd = "";
      try {
        cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      } catch {
        continue;
      }
      if (running(pid) && cmd.includes(workerScript)) process.kill(pid, "SIGKILL");
    }
  }
});
