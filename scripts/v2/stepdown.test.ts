// Synthetic tests of the A21 step-down runner (scripts/v2/stepdown.ts): it
// reproduces the family's section 4 reality check before computing anything,
// appends one hash-chained line, writes its report with the short list under
// A21 beside section 1's, runs once per family line, and writes nothing when
// the family line, the report or the data disagree. Synthetic panels only;
// nothing here reads the cache.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { familyResults, GENESIS, readTrials, sha256 } from "../../lib/v2/lab/ledger.ts";
import { realityCheck } from "../../lib/v2/lab/reality-check.ts";
import { studentisedStepDown } from "../../lib/v2/lab/stepdown.ts";
import { explorePanel, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Panel, PanelId } from "../../lib/v2/types.ts";
import { appendFamilyLine, evaluateTrial, panelState, parseFamilyLines, realityTrial, rng, runExploration, type ExplorationReport, type Git, type GridTrial } from "./explore.ts";
import { calibrationProblems, changedSince, familyLineProblems, stepDownDone, CALIBRATION, calibratedLevel, type CalibrationFile } from "./a21.ts";
import {
  A21_FAMILIES,
  A21_FAMILY_LINE,
  A21_LABEL,
  A21_MARK,
  appendStepDownLine,
  calibratedLevelFrom,
  checkStepDownAgainstHead,
  confirmableOnMembers,
  latestFamilyLine,
  parseStepDownArgs,
  parseStepDownLines,
  runStepDown,
  shortlistWithA21,
  stepdownFileFor,
  type StepDownLine,
  type StepDownOptions,
  type StepDownReport,
} from "./stepdown.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function rawPanel(id: PanelId, ids: string[], start: string, T: number, seed: number): Panel {
  const months = monthRange(start, monthRange(start, "2200-01")[T - 1]);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return { id, label: `synthetic ${id}`, months, basis: "synthetic", sources: [], members: ids.map((m) => ({ id: m, label: m, excess: Float64Array.from(months, () => 0.03 * normal()), inputs: {} })) };
}

const GRID_1: GridTrial[] = [
  { family: "A", panel: "P7", signal: "mom_1_3", event: "relative", h: 1 },
  { family: "A", panel: "P6", signal: "mom_0_3", event: "relative", h: 1 },
  { family: "B", panel: "P7", signal: "trend_12", event: "directional", h: 1 },
];
const GRID_2: GridTrial[] = [
  { family: "A", panel: "P7", signal: "mom_1_6", event: "relative", h: 3 },
  { family: "A", panel: "P6", signal: "mom_0_6", event: "relative", h: 1 },
  { family: "B", panel: "P7", signal: "trend_12", event: "directional", h: 3 },
];

let clock = Date.parse("2026-12-22T00:00:00Z");
const now = () => new Date((clock += 1000));

async function setup(seed = 1) {
  const root = mkdtempSync(path.join(tmpdir(), "v2-stepdown-"));
  const dir = path.join(root, "research", "v2");
  mkdirSync(dir, { recursive: true });
  const panels: Partial<Record<PanelId, ExplorePanel>> = {
    P7: explorePanel(rawPanel("P7", ["mkt", "smb", "hml", "mom"], "1963-01", 312, seed)),
    P6: explorePanel({ ...rawPanel("P6", ["energy", "agriculture", "fertilizers"], "1964-01", 300, seed + 1), averaged: true }),
  };
  const files = { ledgerFile: path.join(dir, "trials.jsonl"), familiesFile: path.join(dir, "families.jsonl") };
  for (const [name, grid] of [["grid-1", GRID_1], ["grid-2", GRID_2]] as const) {
    writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ trials: grid }));
    await runExploration({ panels, grid, gridFile: `research/v2/${name}.json`, root, ...files, outFile: path.join(dir, `exploration-${name}.json`), stride: 4, now });
  }
  const opts: StepDownOptions = {
    panels,
    family: "A",
    gridFile: "research/v2/grid-2.json",
    ...files,
    explorationFile: path.join(dir, "exploration-grid-2.json"),
    stepdownFile: path.join(dir, "stepdown.jsonl"),
    outFile: path.join(dir, "stepdown-2.json"),
    level: 0.1,
    now,
  };
  return { root, dir, panels, files, opts };
}

test("A21: the step-down reproduces the family line, appends one line and writes a report labelled post hoc, with section 1's short list beside the one under A21", async () => {
  const { opts, files } = await setup();
  const fam = latestFamilyLine(files.familiesFile, "A", opts.gridFile).line;
  assert.equal(fam.trials.length, 4, "family A holds both grids' trials (A20)");
  const r = await runStepDown(opts);
  const lines = parseStepDownLines(readFileSync(opts.stepdownFile, "utf8"));
  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.equal(line.amendment, "A21");
  assert.equal(line.label, A21_LABEL);
  assert.match(line.label, /post hoc/);
  assert.equal(line.familyLine, latestFamilyLine(files.familiesFile, "A", opts.gridFile).hash);
  assert.deepEqual(line.reproduced, { p: fam.realityCheck.p, pNetSharpe: fam.realityCheck.pNetSharpe });
  assert.equal(line.draws, fam.realityCheck.draws);
  assert.equal(line.stride, 4);
  assert.ok(line.draws >= 30, `${line.draws} draws`);
  assert.equal(line.trials, 4);
  assert.deepEqual(line.bss.entries.map((e) => e.trial), fam.trials, "entries in ledger order");
  assert.ok(line.bss.entries.every((e) => e.status === "tested" && e.pAdjusted !== null && e.t !== null));
  assert.equal(line.bss.familyP, Math.min(...line.bss.entries.map((e) => e.pAdjusted!)));
  const rep = JSON.parse(readFileSync(opts.outFile, "utf8")) as StepDownReport;
  assert.equal(rep.status, "exploratory, post hoc (amendment A21)");
  assert.match(rep.about, /POST HOC/);
  assert.equal(rep.sectionFour.p, fam.realityCheck.p);
  assert.equal(rep.trials.length, 4);
  assert.deepEqual(rep.trials.map((t) => t.bssStepDown.rank), [1, 2, 3, 4], "trials by rank");
  for (const t of rep.trials) {
    assert.equal(t.meetsA21, t.bss > 0 && t.netSharpe > 0 && t.bssStepDown.pAdjusted! <= 0.1);
    assert.equal(t.confirmable, false, "P6 and P7 have no member holdout");
    assert.equal(t.admittedA21, false, "a trial Stage 3 cannot confirm is not admitted");
  }
  assert.ok(rep.shortlistWithA21.every((e) => e.basis === "section 1"));
  assert.ok(!readdirSync(path.dirname(opts.outFile)).some((f) => f.includes(".tmp-")), "no temporary report left behind");
  assert.equal(rep.stepDown.level, 0.1);
  assert.equal(line.level, 0.1);
  // The short list with A21: section 1's eligible trials keep their basis; family A trials enter only by A21.
  const expl = JSON.parse(readFileSync(opts.explorationFile, "utf8")) as ExplorationReport;
  const eligible = new Set(expl.trials.filter((t) => t.selection.eligible).map((t) => t.specHash));
  for (const e of rep.shortlistWithA21) {
    if (e.basis === "section 1") assert.ok(eligible.has(e.specHash));
    else {
      assert.equal(e.family, "A");
      assert.ok(rep.trials.find((t) => t.specHash === e.specHash)!.meetsA21);
    }
  }
  assert.deepEqual(rep.shortlistByRule, expl.shortlistByRule);
  assert.equal(r.bss.familyP, rep.stepDown.familyP);
});

test("A21 runs once: a second computation for the same family line is refused and writes nothing", async () => {
  const { opts } = await setup(3);
  await runStepDown(opts);
  const before = readFileSync(opts.stepdownFile, "utf8");
  await assert.rejects(runStepDown(opts), /runs once/);
  assert.equal(readFileSync(opts.stepdownFile, "utf8"), before);
});

test("nothing is written when the family line is not reproduced, the report disagrees, the grid is not the family's latest, or the data changed", async () => {
  const { opts, files, dir, panels } = await setup(5);
  // A family line whose p differs from what the draws give (report changed to match, chain re-hashed).
  const famText = readFileSync(files.familiesFile, "utf8");
  const fams = parseFamilyLines(famText);
  const forged = path.join(dir, "families-forged.jsonl");
  for (const l of fams) {
    const { prev: _p, ...rest } = l;
    appendFamilyLine(forged, l.family === "A" && l.gridFile === opts.gridFile ? { ...rest, realityCheck: { ...rest.realityCheck, p: 0.0123 } } : rest);
  }
  const rep = JSON.parse(readFileSync(opts.explorationFile, "utf8")) as ExplorationReport;
  rep.families.A.realityCheck.p = 0.0123;
  const forgedReport = path.join(dir, "exploration-forged.json");
  writeFileSync(forgedReport, JSON.stringify(rep));
  await assert.rejects(runStepDown({ ...opts, familiesFile: forged, explorationFile: forgedReport }), /does not reproduce family A's line \(p /);
  // The report's reality check is not the family line's.
  await assert.rejects(runStepDown({ ...opts, explorationFile: forgedReport }), /is not the family line's/);
  // Not the family's latest grid.
  await assert.rejects(runStepDown({ ...opts, gridFile: "research/v2/grid-1.json" }), /latest line is from research\/v2\/grid-2.json/);
  // Changed data: a panel's returns differ from those the ledger's trials were scored on.
  const changed = { ...panels, P7: explorePanel(rawPanel("P7", ["mkt", "smb", "hml", "mom"], "1963-01", 312, 99)) };
  await assert.rejects(runStepDown({ ...opts, panels: changed }), /differs from its ledger line|another quarantine digest/);
  assert.ok(!existsSync(opts.stepdownFile) && !existsSync(opts.outFile), "nothing written");
});

test("the step-down ledger is append-only and hash-chained; arguments cover family A only and the real computation takes no stride", async () => {
  const { opts } = await setup(7);
  await runStepDown(opts);
  const text = readFileSync(opts.stepdownFile, "utf8");
  assert.equal(parseStepDownLines(text)[0].prev, GENESIS);
  assert.throws(() => parseStepDownLines(text.replace('"family":"A"', '"family":"Z"').replace(/"prev":"[^"]*"/, '"prev":"x"')), /prev does not match/);
  assert.throws(() => parseStepDownLines(text.slice(0, -3)), /incomplete/);
  assert.deepEqual(A21_FAMILIES, ["A"]);
  assert.equal(parseStepDownArgs([]).family, "A");
  assert.equal(parseStepDownArgs([]).grid, "research/v2/grid-2.json");
  assert.throws(() => parseStepDownArgs(["--family", "B"]), /covers family A only/);
  assert.throws(() => parseStepDownArgs(["--stride", "5"]), /dry-run only/);
  assert.throws(() => parseStepDownArgs(["--grid", "research/v2/grid-1.json"]), /dry-run only/);
  assert.throws(() => parseStepDownArgs(["--bogus"]), /unknown argument/);
  assert.equal(parseStepDownArgs(["--dry-run", "--stride", "5"]).stride, 5);
  assert.equal(path.basename(stepdownFileFor("research/v2/grid-2.json")), "stepdown-2.json");
});

test("the committed record: family A's latest line is grid 2's, and exploration-2.json reports the same reality check", () => {
  const famFile = path.join(HERE, "..", "..", "research", "v2", "families.jsonl");
  const { line } = latestFamilyLine(famFile, "A", "research/v2/grid-2.json");
  const rep = JSON.parse(readFileSync(path.join(HERE, "..", "..", "research", "v2", "exploration-2.json"), "utf8")) as ExplorationReport;
  assert.deepEqual(rep.families.A.realityCheck, line.realityCheck);
  assert.equal(line.trials.length, 110);
  // The SHA-256 A21 names is that line's, checked independently: the next line's prev is the hash of its text.
  const text = readFileSync(famFile, "utf8");
  const lines = parseFamilyLines(text);
  const idx = lines.findIndex((l) => l.family === "A" && l.gridFile === "research/v2/grid-2.json");
  assert.equal(lines[idx + 1].prev, A21_FAMILY_LINE.sha256);
  assert.equal(latestFamilyLine(famFile, "A", "research/v2/grid-2.json").hash, A21_FAMILY_LINE.sha256);
  assert.deepEqual([line.realityCheck.draws, line.realityCheck.G, line.realityCheck.stride], [A21_FAMILY_LINE.draws, A21_FAMILY_LINE.G, A21_FAMILY_LINE.stride]);
});

test("A21's wiring: BSS draws feed the BSS step-down and net Sharpe draws the net Sharpe one, with the observed scores of the report", async () => {
  const { opts, files, panels } = await setup(11);
  const r = await runStepDown(opts);
  // Rebuild independently: the ledger's family A trials, re-scored, the reality check with draws kept, the step-down on each score.
  const trials = familyResults(readTrials(files.ledgerFile), "A");
  const states = new Map<PanelId, ReturnType<typeof panelState>>();
  const st = (id: PanelId) => states.get(id) ?? states.set(id, panelState(panels[id]!)).get(id)!;
  const evals = trials.map((t) => evaluateTrial(st(t.spec.panel), t.spec));
  const fam = latestFamilyLine(files.familiesFile, "A", opts.gridFile).line;
  const rc = realityCheck(evals.map((ev) => realityTrial(st(ev.spec.panel), ev)), { stride: fam.realityCheck.stride, keepTrialDraws: true });
  const bss = studentisedStepDown(rc.trialDraws!.map((d) => ({ id: d.id, observed: d.observed.bss, draws: d.bss })));
  const net = studentisedStepDown(rc.trialDraws!.map((d) => ({ id: d.id, observed: d.observed.netSharpe, draws: d.netSharpe })));
  assert.deepEqual(r.bss, bss);
  assert.deepEqual(r.netSharpe, net);
  assert.notDeepEqual(bss.entries.map((e) => e.t), net.entries.map((e) => e.t), "the two scores give different statistics");
  const rep = JSON.parse(readFileSync(opts.outFile, "utf8")) as StepDownReport;
  const line = parseStepDownLines(readFileSync(opts.stepdownFile, "utf8"))[0];
  for (const t of rep.trials) {
    const b = line.bss.entries.find((e) => e.trial === t.specHash)!;
    const n = line.netSharpe.entries.find((e) => e.trial === t.specHash)!;
    assert.equal(b.observed, t.bss);
    assert.equal(n.observed, t.netSharpe);
    assert.equal(t.bssStepDown.t, b.t);
    assert.equal(t.netSharpeStepDown.t, n.t);
  }
});

test("A21 refuses a level outside (0, 0.10], an existing report, and a step-down ledger that holds the family", async () => {
  const { opts } = await setup(13);
  await assert.rejects(runStepDown({ ...opts, level: 0 }), /critical level/);
  await assert.rejects(runStepDown({ ...opts, level: 0.2 }), /critical level/);
  writeFileSync(opts.outFile, "{}");
  await assert.rejects(runStepDown(opts), /already exists; amendment A21 runs once/);
  assert.ok(!existsSync(opts.stepdownFile), "nothing appended");
});

test("the short list with A21: section 1's entries and admitted family A trials by BSS (ties by DSR, a missing one as 0), at most 2 per family and 8 in all", () => {
  type T = ExplorationReport["trials"][number];
  const mk = (id: string, family: string, bss: number, dsr: number | null, eligible: boolean): T =>
    ({ specHash: id, gridFile: "g", family, panel: "P9", signal: "s", event: family === "A" ? "relative" : "directional", h: 1, forecast: { bss }, book: { dsr }, selection: { eligible, familyPStatus: "x" } }) as unknown as T;
  const trials = [
    mk("b1", "B", 0.01, 0.5, true),
    mk("b2", "B", 0.03, 0.2, true),
    mk("b3", "B", 0.02, 0.9, true),
    mk("a1", "A", 0.02, null, false),
    mk("a2", "A", 0.02, 0.4, false),
    mk("a3", "A", 0.05, 0.1, false),
    mk("a4", "A", 0.06, 0.9, false),
  ];
  const admitted = new Map<string, number | null>([["a1", 0.03], ["a2", 0.05], ["a3", 0.01]]);
  const out = shortlistWithA21(trials, "A", admitted);
  assert.deepEqual(out.map((e) => e.specHash), ["a3", "b2", "b3", "a2"], "a4 not admitted; at BSS 0.02 b3 (DSR 0.9) before a2 (0.4) before a1 (null, as 0); 2 per family");
  assert.deepEqual(out.map((e) => e.basis), [A21_MARK, "section 1", "section 1", A21_MARK]);
  assert.equal(out[0].pAdjusted, 0.01);
  assert.match(out[0].note!, /^post hoc \(A21\).*p' = min\(1, 2p\)/);
  assert.equal(out[1].provisional, true, "family B stays provisional (A12)");
  assert.equal(out[1].pAdjusted, null);
  // Another family's trials never enter by A21, and the cap of 8 holds.
  assert.deepEqual(shortlistWithA21(trials, "C", admitted).map((e) => e.specHash), ["b2", "b3"]);
  const many = Array.from({ length: 12 }, (_, i) => mk(`x${i}`, `F${i}`, 0.01 + i / 1000, 0, true));
  assert.equal(shortlistWithA21(many, "A", new Map()).length, 8);
  assert.equal(A21_MARK, "post hoc (A21)");
  assert.equal(confirmableOnMembers("P9"), true);
  assert.equal(confirmableOnMembers("P7"), false);
  assert.equal(confirmableOnMembers("P4"), false);
  assert.equal(confirmableOnMembers("P6"), false);
});

test("the step-down ledger chains its lines, refuses a family twice, and must extend the committed copy", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-stepdown-chain-"));
  const file = path.join(dir, "stepdown.jsonl");
  const base = { amendment: "A21", label: A21_LABEL, gridFile: "g", familyLine: "f", runAt: "t", git: null, protocolSha256: null, level: 0.05, calibration: null, trials: 0, draws: 0, stride: 1, G: 0, minFiniteDraws: 30, reproduced: { p: null, pNetSharpe: null }, bss: { familyP: null, tested: 0, entries: [] }, netSharpe: { familyP: null, tested: 0, entries: [] }, manifest: [] } as Omit<StepDownLine, "prev" | "family">;
  appendStepDownLine(file, { ...base, family: "A" });
  const first = readFileSync(file, "utf8");
  appendStepDownLine(file, { ...base, family: "X" });
  const text = readFileSync(file, "utf8");
  const lines = parseStepDownLines(text);
  assert.equal(lines[0].prev, GENESIS);
  assert.equal(lines[1].prev, sha256(first.slice(0, -1)));
  assert.throws(() => appendStepDownLine(file, { ...base, family: "A" }), /runs once/);
  assert.equal(readFileSync(file, "utf8"), text);
  // Against HEAD (a Git stub): nothing committed, the committed first line, an edited committed line.
  const none: Git = () => {
    throw new Error("not in HEAD");
  };
  assert.deepEqual(checkStepDownAgainstHead(file, "research/v2/stepdown.jsonl", none), { lines: 2, committed: 0 });
  assert.deepEqual(checkStepDownAgainstHead(file, "research/v2/stepdown.jsonl", () => first), { lines: 2, committed: 1 });
  assert.throws(() => checkStepDownAgainstHead(file, "research/v2/stepdown.jsonl", () => first.replace('"level":0.05', '"level":0.10')), /append-only/);
});

test("A21's calibrated level is read from the calibration file and must lie in [0, 0.10]", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-stepdown-cal-"));
  const f = path.join(dir, "cal.json");
  writeFileSync(f, JSON.stringify({ result: { level: 0.043 } }));
  assert.equal(calibratedLevelFrom(f), 0.043);
  writeFileSync(f, JSON.stringify({ result: { level: 0.2 } }));
  assert.throws(() => calibratedLevelFrom(f), /no valid calibrated level/);
  writeFileSync(f, JSON.stringify({ result: {} }));
  assert.throws(() => calibratedLevelFrom(f), /no valid calibrated level/);
});

test("the one real run's guards: the A21 family line, no step-down result anywhere (a staged copy included), and a calibration bound to the line, its code and A23's settings", () => {
  const famFile = path.join(HERE, "..", "..", "research", "v2", "families.jsonl");
  const { line, hash } = latestFamilyLine(famFile, "A", "research/v2/grid-2.json");
  assert.deepEqual(familyLineProblems(line, hash), []);
  assert.match(familyLineProblems(line, "0".repeat(64)).join(), /SHA-256/);
  assert.match(familyLineProblems({ ...line, realityCheck: { ...line.realityCheck, draws: 682 } }, hash).join(), /682 draws/);
  assert.match(familyLineProblems({ ...line, trials: line.trials.slice(1) }, hash).join(), /109 trials/);
  // Run once: the ledger, the report, a committed report, and a staged report each refuse.
  const dir = mkdtempSync(path.join(tmpdir(), "v2-stepdown-done-"));
  const outFile = path.join(dir, "stepdown-2.json");
  assert.deepEqual(stepDownDone({ stepdownLines: 0, outFile, outFileCommitted: false }), []);
  assert.equal(stepDownDone({ stepdownLines: 1, outFile, outFileCommitted: false }).length, 1);
  assert.match(stepDownDone({ stepdownLines: 0, outFile, outFileCommitted: true }).join(), /is committed/);
  writeFileSync(`${outFile}.tmp-123`, "{}");
  assert.match(stepDownDone({ stepdownLines: 0, outFile, outFileCommitted: false }).join(), /staged report stepdown-2.json.tmp-123/);
  writeFileSync(outFile, "{}");
  assert.equal(stepDownDone({ stepdownLines: 0, outFile, outFileCommitted: false }).length, 2);
  // The calibration: every binding checked.
  const reps = Array.from({ length: CALIBRATION.replicates }, (_, i) => ({ seed: CALIBRATION.firstSeed + i, familyP: (i + 1) / 500, draws: line.realityCheck.draws }));
  const good: CalibrationFile = {
    config: CALIBRATION,
    familyLine: hash,
    trialIds: [...line.trials],
    manifest: line.manifest,
    git: { head: "abc1234", clean: true },
    protocolSha256: "p",
    result: { level: calibratedLevel(reps.map((r) => r.familyP)).level, draws: line.realityCheck.draws },
    replicates: reps,
  };
  const now: { protocolSha256: string; changedSince: (head: string) => string[] } = { protocolSha256: "p", changedSince: () => [] };
  assert.deepEqual(calibrationProblems(good, line, hash, now), []);
  const bad = (c: Partial<CalibrationFile>, n = now) => calibrationProblems({ ...good, ...c }, line, hash, n).join("; ");
  assert.match(bad({ config: { ...CALIBRATION, replicates: 399 } as unknown as typeof CALIBRATION }), /settings/);
  assert.match(bad({ familyLine: "x" }), /another family line/);
  assert.match(bad({ trialIds: line.trials.slice(1) }), /trials/);
  assert.match(bad({ manifest: [] }), /raw-file versions/);
  assert.match(bad({ replicates: reps.slice(1) }), /seeds/);
  assert.match(bad({ replicates: reps.map((r, i) => (i === 7 ? { ...r, draws: 600 } : r)) }), /draws/);
  assert.match(bad({ result: { level: 0.1, draws: line.realityCheck.draws } }), /not the rule's level/);
  assert.match(bad({ git: { head: "abc1234", clean: false } }), /clean committed tree/);
  assert.match(bad({}, { protocolSha256: "q", changedSince: () => [] }), /protocol has changed/);
  assert.match(bad({}, { protocolSha256: "p", changedSince: () => ["lib/v2/lab/stepdown.ts"] }), /changed since it was computed: lib\/v2\/lab\/stepdown.ts/);
  // changedSince asks git for the rule and code paths only, from the calibration's commit to HEAD.
  let asked: string[] = [];
  const git: Git = (args) => {
    asked = args;
    return "lib/v2/lab/stepdown.ts\n\n";
  };
  assert.deepEqual(changedSince("abc1234", git), ["lib/v2/lab/stepdown.ts"]);
  assert.deepEqual(asked.slice(0, 4), ["diff", "--name-only", "abc1234", "HEAD"]);
  assert.ok(asked.includes("lib/v2") && asked.includes("research/v2/PROTOCOL.md") && asked.includes("research/v2/families.jsonl"));
  assert.deepEqual(changedSince("not a sha", git), ["not a commit: not a sha"]);
});

test("a failed append removes the staged report, so nothing is left that looks like a result", async () => {
  const { opts, dir } = await setup(17);
  // The step-down ledger's directory is a regular file: the run-once checks pass, the report is staged, and the
  // append fails.
  writeFileSync(path.join(dir, "blocker"), "");
  await assert.rejects(runStepDown({ ...opts, stepdownFile: path.join(dir, "blocker", "stepdown.jsonl") }), /ENOTDIR|EEXIST/);
  assert.ok(!readdirSync(dir).some((f) => f.includes(".tmp-")), "the staged report was removed");
  assert.ok(!existsSync(opts.outFile));
});
