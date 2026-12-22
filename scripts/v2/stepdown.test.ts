// Synthetic tests of the A21 step-down runner (scripts/v2/stepdown.ts): it
// reproduces the family's section 4 reality check before computing anything,
// appends one hash-chained line, writes its report with the short list under
// A21 beside section 1's, runs once per family line, and writes nothing when
// the family line, the report or the data disagree. Synthetic panels only;
// nothing here reads the cache.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { GENESIS } from "../../lib/v2/lab/ledger.ts";
import { explorePanel, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Panel, PanelId } from "../../lib/v2/types.ts";
import { appendFamilyLine, parseFamilyLines, rng, runExploration, type ExplorationReport, type GridTrial } from "./explore.ts";
import { A21_FAMILIES, A21_LABEL, latestFamilyLine, parseStepDownArgs, parseStepDownLines, runStepDown, stepdownFileFor, type StepDownOptions, type StepDownReport } from "./stepdown.ts";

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
  for (const t of rep.trials) assert.equal(t.meetsA21, t.bss > 0 && t.netSharpe > 0 && t.bssStepDown.pAdjusted! <= 0.1);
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
});
