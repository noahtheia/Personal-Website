// Synthetic tests of the exploration runner (scripts/v2/explore.ts): the grid
// check, the ledger written one trial at a time, the family summary lines, the
// exploration report, refusals (duplicates, uncommitted rules, edited ledger,
// non-explore panels) and the static guard that the runner cannot load
// quarantined data. Synthetic panels only; nothing here reads the cache.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { GENESIS, parseLedger, sha256, specHash } from "../../lib/v2/lab/ledger.ts";
import { trialSharpeVariance } from "../../lib/v2/lab/portfolio.ts";
import { explorePanel, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Panel, PanelId } from "../../lib/v2/types.ts";
import {
  appendFamilyLine,
  checkFamiliesAgainstHead,
  checkLedgerAgainstHead,
  commitState,
  evaluateTrial,
  EXPLORATION,
  explorationFileFor,
  familyHorizons,
  forecastSpecOf,
  grossDsr,
  NOT_CONFIRMED_FAMILIES,
  NOT_CONFIRMED_NOTE,
  P_AS_SPECIFIED,
  P_UNCALIBRATED,
  parseFamilyLines,
  parseGrid,
  panelState,
  PROVISIONAL_FAMILIES,
  PROVISIONAL_NOTE,
  realityTrial,
  rng,
  runExploration,
  shortlistStatus,
  syntheticPanel,
  trialReach,
  trialSpec,
  Z_OWN_EXPANDING,
  type ExplorationReport,
  type FamilyLine,
  type Git,
  type GridTrial,
  uncommittedSources,
} from "./explore.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function rawPanel(id: PanelId, ids: string[], start: string, T: number, seed: number): Panel {
  const months = monthRange(start, monthRange(start, "2200-01")[T - 1]);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return {
    id,
    label: `synthetic ${id}`,
    months,
    basis: "synthetic",
    sources: [],
    members: ids.map((m) => ({ id: m, label: m, excess: Float64Array.from(months, () => 0.03 * normal()), inputs: {} })),
  };
}

const GRID: GridTrial[] = [
  { family: "A", panel: "P7", signal: "mom_1_3", event: "relative", h: 1 },
  { family: "A", panel: "P7", signal: "mom_1_3", event: "relative", h: 3 },
  { family: "A", panel: "P6", signal: "mom_0_3", event: "relative", h: 1 },
  { family: "B", panel: "P7", signal: "trend_12", event: "directional", h: 1 },
];

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "v2-explore-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  writeFileSync(path.join(root, "research", "v2", "grid-t.json"), JSON.stringify({ trials: GRID }));
  const panels: Partial<Record<PanelId, ExplorePanel>> = {
    P7: explorePanel(rawPanel("P7", ["mkt", "smb", "hml", "mom"], "1963-01", 312, 1)),
    // P6 is built from period averages (commodities.ts sets the flag; amendment A1).
    P6: explorePanel({ ...rawPanel("P6", ["energy", "agriculture", "fertilizers"], "1964-01", 300, 2), averaged: true }),
  };
  return {
    root,
    panels,
    files: { ledgerFile: path.join(root, "research", "v2", "trials.jsonl"), familiesFile: path.join(root, "research", "v2", "families.jsonl"), outFile: path.join(root, "research", "v2", "exploration.json") },
  };
}

let clock = Date.parse("2026-12-22T00:00:00Z");
const now = () => new Date((clock += 1000));

test("the grid check: valid grids pass; unknown fields, duplicates, bad signals and combos without components fail", () => {
  assert.equal(parseGrid({ trials: GRID }).length, 4);
  const grid1 = JSON.parse(readFileSync(path.join(HERE, "..", "..", "research", "v2", "grid-1.json"), "utf8"));
  assert.equal(parseGrid(grid1).length, grid1.trials.length);
  assert.throws(() => parseGrid({ trials: [] }), /no trials/);
  assert.throws(() => parseGrid({ trials: [{ ...GRID[0], extra: 1 }] }), /unknown fields extra/);
  assert.throws(() => parseGrid({ trials: [GRID[0], { ...GRID[0] }] }), /duplicates grid trial 1/);
  assert.throws(() => parseGrid({ trials: [{ ...GRID[0], signal: "momentum" }] }), /unknown signal/);
  assert.throws(() => parseGrid({ trials: [{ ...GRID[0], panel: "P5", signal: "combo" }] }), /combo components/);
  assert.throws(() => parseGrid({ trials: [{ ...GRID[0], panel: "P12" }] }), /bad panel/);
  assert.throws(() => parseGrid({ trials: [{ ...GRID[0], h: 0 }] }), /horizon/);
  // Standardisation follows signals.ts unless the grid says otherwise; it is part of the spec hash.
  assert.equal(trialSpec(GRID[3]).extra?.crossSectional, false);
  assert.equal(trialSpec(GRID[0]).extra?.crossSectional, true);
  assert.notEqual(specHash(trialSpec(GRID[3])), specHash(trialSpec({ ...GRID[3], crossSectional: true })));
  assert.equal(trialSpec(GRID[2]).costsBp, 20);
  assert.equal(trialSpec(GRID[0]).costsBp, 10);
});

test("A4 and A10: directional scores are standardised by their own expanding mean and sd, recorded in the spec; relative ones are cross-sectional", () => {
  assert.deepEqual(trialSpec(GRID[3]).extra, { crossSectional: false, zStandardise: Z_OWN_EXPANDING });
  assert.equal(Z_OWN_EXPANDING, "own-expanding-36");
  assert.deepEqual(trialSpec(GRID[0]).extra, { crossSectional: true });
  assert.deepEqual(forecastSpecOf(trialSpec(GRID[3])), { event: "directional", h: 1, gap: 0, crossSectional: false });
  // A spec that asks for the raw score (no A4 standardisation) cannot be evaluated, nor one that mixes the two.
  const raw = { ...trialSpec(GRID[3]), extra: { crossSectional: false } };
  assert.throws(() => forecastSpecOf(raw), /amendment A4/);
  assert.throws(() => forecastSpecOf({ ...trialSpec(GRID[0]), extra: { crossSectional: true, zStandardise: Z_OWN_EXPANDING } }), /only to scores that are not cross-sectional/);
  assert.throws(() => forecastSpecOf({ ...trialSpec(GRID[0]), extra: { crossSectional: true, lag: 2 } }), /unknown spec.extra fields lag/);
});

test("A1: trials on a period-average panel carry gap 1 in the spec (a distinct spec hash) and run with it; a spec that disagrees with its panel is refused", () => {
  const { panels } = setup();
  const p6 = panels.P6!;
  assert.equal(p6.averaged, true, "explorePanel keeps the flag");
  const spec = trialSpec(GRID[2], p6);
  assert.deepEqual(spec.extra, { crossSectional: true, gap: 1 });
  assert.notEqual(specHash(spec), specHash(trialSpec(GRID[2])));
  assert.equal(forecastSpecOf(spec).gap, 1);
  assert.throws(() => forecastSpecOf({ ...spec, extra: { crossSectional: true, gap: 2 } }), /gap must be 1 or absent/);
  assert.throws(() => forecastSpecOf({ ...spec, extra: { crossSectional: true, gap: 0 } }), /leaving it out/);
  // P7 is not averaged: no gap.
  assert.deepEqual(trialSpec(GRID[0], panels.P7!).extra, { crossSectional: true });
  assert.throws(() => trialSpec(GRID[0], p6), /given panel P6/);
  const st = panelState(p6);
  assert.throws(() => evaluateTrial(st, trialSpec(GRID[2])), /gap 0, but panel P6 is built from period averages/);
  assert.throws(() => evaluateTrial(panelState(panels.P7!), { ...trialSpec(GRID[0]), extra: { crossSectional: true, gap: 1 } }), /is not built from period averages/);
  const ev = evaluateTrial(st, spec);
  assert.ok(ev.forecast.n > 0 && ev.book.n > 0);
  // The reach counts the gap (A3): mom_0_3 reads t − 2 .. t, h = 1, gap 1.
  assert.equal(trialReach(spec), 2 + 1 + 1);
  assert.equal(realityTrial(st, ev).reach, 4);
});

test("A9: grid-1.json declares family B at h = 1 and h = 3 on P2 and P7, and the runner runs and counts every one of them", () => {
  const grid1 = parseGrid(JSON.parse(readFileSync(path.join(HERE, "..", "..", "research", "v2", "grid-1.json"), "utf8")));
  const b = grid1.filter((g) => g.family === "B");
  assert.deepEqual(
    b.map((g) => `${g.panel}/${g.signal}/${g.event}/h${g.h}`),
    ["P2/trend_12/directional/h1", "P2/trend_12/directional/h3", "P7/trend_12/directional/h1", "P7/trend_12/directional/h3"],
  );
  const lines = familyHorizons(grid1);
  assert.ok(lines.includes("family B: h = 1, 3 on P2, P7 (4 trials)"), lines.join("; "));
  assert.ok(lines.includes("family D: h = 1, 3 on P5 (2 trials)"), lines.join("; "));
  // The reality check's G for each grid-1 family (A3): family A 62 + P6's gap, B 11 + 3, D 0 + 3.
  const avg = { P6: true } as Record<string, boolean>;
  const G = (f: string) => Math.max(...grid1.filter((g) => g.family === f).map((g) => trialReach(trialSpec(g, { id: g.panel, averaged: avg[g.panel] }))));
  assert.deepEqual([G("A"), G("B"), G("D")], [63, 14, 3]);
  assert.equal(Math.max(...grid1.filter((g) => g.family === "A" && g.panel !== "P6").map((g) => trialReach(trialSpec(g)))), 62, "protocol A3: 62 for family A without the gap");
});

test("A10: families.jsonl is append-only and hash-chained", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-families-"));
  const file = path.join(dir, "families.jsonl");
  const line = (family: string): Omit<FamilyLine, "prev"> => ({
    family,
    runAt: "2026-12-22T00:00:00.000Z",
    gridFile: "research/v2/grid-t.json",
    trials: ["a".repeat(64)],
    quarantineDigests: { P7: "b".repeat(64) },
    realityCheck: { p: 0.5, pNetSharpe: 0.4, pStatus: P_AS_SPECIFIED, draws: 10, finiteDraws: { bss: 10, netSharpe: 10 }, stride: 1, G: 4, calendars: [] },
    observedBest: { bss: 0, bssTrial: null, netSharpe: 0, netSharpeTrial: null },
    deflation: { trials: 1, sharpeVariance: null, netSharpeVariance: null },
    manifest: [],
  });
  const a = appendFamilyLine(file, line("A"));
  const b = appendFamilyLine(file, line("B"));
  const c = appendFamilyLine(file, line("D"));
  const text = readFileSync(file, "utf8");
  const raw = text.slice(0, -1).split("\n");
  assert.equal(a.prev, GENESIS);
  assert.equal(b.prev, sha256(raw[0]));
  assert.equal(c.prev, sha256(raw[1]));
  assert.deepEqual(parseFamilyLines(text).map((l) => l.family), ["A", "B", "D"]);
  // An edit, a deletion, a reorder or a truncation of any line but the last breaks the chain.
  assert.throws(() => parseFamilyLines(text.replace('"family":"A"', '"family":"Z"')), /prev does not match/);
  assert.throws(() => parseFamilyLines(`${raw[0]}\n${raw[2]}\n`), /prev does not match/);
  assert.throws(() => parseFamilyLines(`${raw[1]}\n${raw[0]}\n${raw[2]}\n`), /prev does not match/);
  assert.throws(() => parseFamilyLines(text.slice(0, -5)), /incomplete/);
  // The last line is protected against the committed copy: it may only grow.
  const head: Git = (args) => (args[0] === "show" ? text : "");
  assert.deepEqual(checkFamiliesAgainstHead(file, "research/v2/families.jsonl", head), { lines: 3 });
  writeFileSync(file, text.replace('"family":"D"', '"family":"C"'));
  assert.throws(() => checkFamiliesAgainstHead(file, "research/v2/families.jsonl", head), /append-only/);
  // appendFamilyLine refuses to extend a broken file.
  writeFileSync(file, text.replace('"family":"A"', '"family":"Z"'));
  assert.throws(() => appendFamilyLine(file, line("A")), /prev does not match/);
});

test("a run appends each trial before the next, then one summary line per family, then the report", async () => {
  const { root, panels, files } = setup();
  const seen: number[] = [];
  const r = await runExploration({
    panels,
    grid: GRID,
    gridFile: "research/v2/grid-t.json",
    root,
    ...files,
    stride: 25,
    now,
    onAppended: (i, trial) => {
      const lines = parseLedger(readFileSync(files.ledgerFile, "utf8"));
      assert.equal(lines.length, i + 1, "the trial is in the ledger before the next one is evaluated");
      assert.equal(trial.specHash, specHash(trialSpec(GRID[i], panels[GRID[i].panel])));
      seen.push(i);
    },
  });
  assert.deepEqual(seen, [0, 1, 2, 3]);
  assert.equal(r.appended, 4);
  const ledger = parseLedger(readFileSync(files.ledgerFile, "utf8"));
  assert.equal(ledger.length, 4);
  for (const t of ledger) {
    assert.equal(t.gridFile, "research/v2/grid-t.json");
    assert.equal(t.realityCheck, null);
    assert.ok(t.metrics && t.metrics.nForecasts > 0);
    assert.ok(t.metrics!.months![0] >= panels[t.spec.panel]!.explorationFrom);
    assert.equal(t.quarantineDigest, panels[t.spec.panel]!.quarantineDigest);
  }
  // The first trial of a family is deflated with N = 1: its DSR is its PSR against 0.
  const report = JSON.parse(readFileSync(files.outFile, "utf8")) as ExplorationReport;
  const first = report.trials.find((t) => t.specHash === ledger[0].specHash)!;
  assert.ok(Math.abs((ledger[0].metrics!.dsr ?? NaN) - first.book.psr) < 1e-12);
  assert.equal(first.dsrAtRun, ledger[0].metrics!.dsr);
  // A10: the ledger's DSR of the k-th trial of a family deflates with the family's first k trials; the report's book.dsr with all of them.
  const famA = ledger.filter((t) => t.spec.family === "A");
  const sharpes = famA.map((t) => t.metrics!.grossSharpe!);
  const second = report.trials.find((t) => t.specHash === famA[1].specHash)!;
  assert.ok(Math.abs(famA[1].metrics!.dsr! - grossDsr(second.book, 2, trialSharpeVariance(sharpes.slice(0, 2)))) < 1e-12);
  assert.ok(Math.abs(second.book.dsr - grossDsr(second.book, 3, trialSharpeVariance(sharpes))) < 1e-12);
  assert.notEqual(second.book.dsr, famA[1].metrics!.dsr);
  // A1: the P6 trial ran with its gap; A4: the directional trial with its own expanding standardisation.
  const p6 = report.trials.find((t) => t.panel === "P6")!;
  assert.equal(p6.gap, 1);
  assert.equal(ledger.find((t) => t.spec.panel === "P6")!.spec.extra?.gap, 1);
  const dir = report.trials.find((t) => t.event === "directional")!;
  assert.equal(dir.zStandardise, Z_OWN_EXPANDING);
  // A5: each directional trial reports its buy-and-hold book, in the report and the ledger; relative trials do not.
  assert.ok(dir.buyAndHold && Number.isFinite(dir.buyAndHold.netSharpe) && dir.buyAndHold.n === dir.book.n);
  const dirLine = ledger.find((t) => t.spec.event === "directional")!;
  assert.equal(dirLine.metrics!.bhNetSharpe, dir.buyAndHold.netSharpe);
  for (const t of report.trials.filter((x) => x.event === "relative")) assert.equal(t.buyAndHold, null);
  for (const t of ledger.filter((x) => x.spec.event === "relative")) assert.ok(!("bhNetSharpe" in t.metrics!));

  const fam = parseFamilyLines(readFileSync(files.familiesFile, "utf8"));
  assert.deepEqual(
    fam.map((f) => [f.family, f.trials.length]),
    [
      ["A", 3],
      ["B", 1],
    ],
  );
  for (const f of fam) {
    assert.ok(f.realityCheck.p !== null && f.realityCheck.p > 0 && f.realityCheck.p <= 1);
    assert.equal(f.realityCheck.stride, 25);
    assert.ok(f.realityCheck.draws > 0);
  }
  assert.equal(fam[0].realityCheck.calendars.length, 2, "P7 trials share one shifted calendar, P6 has its own");
  assert.deepEqual(fam[0].deflation.trials, 3);
  // A3: G = the family's largest lookback + h + gap (A: mom_1_3 reads t − 3 .. t − 1, h 3 → 6; B: trend_12, h 1 → 12); offsets 1, 26, ... ≤ L − G − 1.
  assert.deepEqual(
    fam.map((f) => f.realityCheck.G),
    [6, 12],
  );
  for (const f of fam) for (const c of f.realityCheck.calendars) assert.equal(c.draws, Math.floor((c.L - f.realityCheck.G - 2) / 25) + 1);
  // A5: family B's p is labelled uncalibrated, family A's is not.
  assert.deepEqual(
    fam.map((f) => f.realityCheck.pStatus),
    [P_AS_SPECIFIED, P_UNCALIBRATED],
  );
  assert.equal(P_UNCALIBRATED, "uncalibrated (Stage 2 pending)");

  assert.equal(report.status, "exploratory");
  assert.equal(report.families.B.realityCheck.pStatus, P_UNCALIBRATED);
  for (const t of report.trials) assert.equal(t.selection.familyPStatus, t.family === "B" ? P_UNCALIBRATED : P_AS_SPECIFIED);
  assert.deepEqual(report.trialCounts, { total: 4, byFamily: { A: 3, B: 1 } });
  assert.deepEqual(Object.keys(report.quarantine.panels).sort(), ["P6", "P7"]);
  assert.equal(report.quarantine.panels.P6.explorationFrom, "1965-01");
  for (const t of report.trials) {
    assert.equal(t.forecast.murphy.table.length, 10);
    assert.equal(t.selection.familyP, report.families[t.family].realityCheck.p);
    assert.equal(t.selection.meetsRule, t.selection.bssPositive && t.selection.netSharpePositive && (t.selection.familyP ?? 1) <= 0.1);
    // Families A and B can be confirmed (protocol section 5), so eligibility is the rule.
    assert.equal(t.selection.confirmable, true);
    assert.equal(t.selection.note, null);
    assert.equal(t.selection.eligible, t.selection.meetsRule);
  }
  // A8: each panel's basis text and source keys are recorded with the run.
  assert.equal(report.quarantine.panels.P7.basis, "synthetic");
  assert.deepEqual(report.quarantine.panels.P6.sources, []);
  // Derived statistics only: no monthly series anywhere in the report.
  const longest = (x: unknown): number => (Array.isArray(x) ? Math.max(x.length, ...x.map(longest)) : x && typeof x === "object" ? Math.max(0, ...Object.values(x).map(longest)) : 0);
  assert.ok(longest(report) <= 10, `an array of ${longest(report)} entries in the report`);
});

/** Run the same skilled trial (mom_0_1 on six AR(1) members, coefficient 0.5: last month's return predicts which member beats the panel average next month) in each of the given families. */
async function sameTrialInFamilies(families: string[]): Promise<ExplorationReport> {
  const root = mkdtempSync(path.join(tmpdir(), "v2-explore-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  const months = monthRange("1963-01", monthRange("1963-01", "2200-01")[479]);
  const u = rng(7);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const members = ["a", "b", "c", "d", "e", "f"].map((id) => {
    const excess = new Float64Array(months.length);
    for (let t = 0; t < months.length; t++) excess[t] = (t ? 0.5 * excess[t - 1] : 0) + 0.03 * normal();
    return { id, label: id, excess, inputs: {} };
  });
  const panel = explorePanel({ id: "P7", label: "synthetic P7", months, basis: "synthetic", sources: [], members });
  const grid: GridTrial[] = families.map((family) => ({ family, panel: "P7", signal: "mom_0_1", event: "relative", h: 1 }));
  writeFileSync(path.join(root, "research", "v2", "grid-t.json"), JSON.stringify({ trials: grid }));
  const files = { ledgerFile: path.join(root, "research", "v2", "trials.jsonl"), familiesFile: path.join(root, "research", "v2", "families.jsonl"), outFile: path.join(root, "research", "v2", "exploration.json") };
  const { report } = await runExploration({ panels: { P7: panel }, grid, gridFile: "research/v2/grid-t.json", root, ...files, stride: 10, now });
  return report;
}

test("family D is reported, not confirmed (protocol section 5): a D trial that meets the rule is never short-listed; the same trial in family A is", async () => {
  assert.deepEqual(NOT_CONFIRMED_FAMILIES, ["D"]);
  const report = await sameTrialInFamilies(["A", "D"]);
  const [a, d] = ["A", "D"].map((f) => report.trials.find((t) => t.family === f)!);
  // Both trials meet the rule on the same data ...
  for (const t of [a, d]) {
    assert.ok(t.forecast.bss > 0 && t.book.netSharpe > 0, `${t.family}: bss ${t.forecast.bss}, net Sharpe ${t.book.netSharpe}`);
    assert.ok(t.selection.familyP !== null && t.selection.familyP <= 0.1, `${t.family}: p ${t.selection.familyP}`);
    assert.equal(t.selection.meetsRule, true);
  }
  // ... but only family A's is eligible and short-listed; family D's stays in the report with its note.
  assert.deepEqual([a.selection.confirmable, a.selection.eligible, a.selection.note], [true, true, null]);
  assert.deepEqual([d.selection.confirmable, d.selection.eligible, d.selection.note], [false, false, NOT_CONFIRMED_NOTE]);
  assert.deepEqual(
    report.shortlistByRule.map((t) => t.family),
    ["A"],
  );
  assert.equal(report.trials.length, 2);
});

test("A12: a family B trial that meets the rule is short-listed as provisional, with a note quoting the protocol; family A's entry is not; family D's is never listed", async () => {
  assert.deepEqual(PROVISIONAL_FAMILIES, ["B"]);
  // The note quotes amendment A12 word for word.
  const protocol = readFileSync(path.join(HERE, "..", "..", "research", "v2", "PROTOCOL.md"), "utf8");
  const quoted = /"(.*)"$/.exec(PROVISIONAL_NOTE)?.[1] ?? "";
  assert.ok(quoted.length > 100 && protocol.includes(`**A12. Family B short-list entries are provisional.** ${quoted}`), "PROVISIONAL_NOTE quotes A12");
  assert.match(PROVISIONAL_NOTE, /^provisional \(protocol amendment A12\): /);
  assert.deepEqual(shortlistStatus("B"), { provisional: true, note: PROVISIONAL_NOTE });
  for (const f of ["A", "C", "D"]) assert.deepEqual(shortlistStatus(f), { provisional: false, note: null }, f);

  const report = await sameTrialInFamilies(["A", "B", "D"]);
  for (const t of report.trials) assert.equal(t.selection.meetsRule, true, t.family);
  const b = report.trials.find((t) => t.family === "B")!;
  assert.equal(b.selection.familyPStatus, P_UNCALIBRATED);
  assert.deepEqual(
    report.shortlistByRule.map((t) => [t.family, t.provisional, t.note]),
    [
      ["A", false, null],
      ["B", true, PROVISIONAL_NOTE],
    ],
  );
  assert.equal(report.shortlistByRule[1].familyPStatus, P_UNCALIBRATED);
  // The report's about text says so.
  assert.match(report.about, /Family B's short-list entries are provisional \(amendment A12/);
  assert.match(report.about, /binding only if the Stage 2 null-size calibration supports its p/);
});

test("a second run refuses before computing anything; --resume recomputes and matches; --rerun appends with its reason", async () => {
  const { root, panels, files } = setup();
  const base = { panels, grid: GRID, gridFile: "research/v2/grid-t.json", root, ...files, stride: 50, now };
  await runExploration(base);
  const before = readFileSync(files.ledgerFile, "utf8");
  await assert.rejects(runExploration(base), /already in the ledger; nothing was run/);
  assert.equal(readFileSync(files.ledgerFile, "utf8"), before);

  const fams = readFileSync(files.familiesFile, "utf8");
  const resumed = await runExploration({ ...base, resume: true });
  assert.equal(resumed.appended, 0);
  assert.equal(resumed.skipped, 4);
  assert.equal(readFileSync(files.ledgerFile, "utf8"), before);
  assert.equal(readFileSync(files.familiesFile, "utf8"), fams, "a resume does not append a family line this grid already appended for the same trials and files");
  assert.equal(parseFamilyLines(fams).length, 2);
  assert.deepEqual(resumed.families.map((f) => f.line.runAt), parseFamilyLines(fams).map((l) => l.runAt), "the report uses the existing lines");

  // A resume against changed data is refused.
  const changed = { ...panels, P7: { ...panels.P7!, members: panels.P7!.members.map((m) => ({ ...m, excess: Float64Array.from(m.excess, (v) => v * 1.5) })) } };
  await assert.rejects(runExploration({ ...base, panels: changed, resume: true }), /different result from its ledger line/);

  const rerun = await runExploration({ ...base, rerunReason: "synthetic data regenerated" });
  assert.equal(rerun.appended, 4);
  const ledger = parseLedger(readFileSync(files.ledgerFile, "utf8"));
  assert.equal(ledger.length, 8);
  assert.equal(ledger[7].note, "rerun: synthetic data regenerated");
  await assert.rejects(runExploration({ ...base, resume: true, rerunReason: "x".repeat(10) }), /exclude each other/);
});

test("a later grid re-scores the family's earlier trials and refuses to test them if the data changed", async () => {
  const { root, panels, files } = setup();
  const first = GRID.slice(0, 2);
  const later: GridTrial[] = [{ family: "A", panel: "P7", signal: "mom_1_6", event: "relative", h: 1 }];
  writeFileSync(path.join(root, "research", "v2", "grid-u.json"), JSON.stringify({ trials: [...later, { ...later[0], h: 3 }] }));
  await runExploration({ panels, grid: first, gridFile: "research/v2/grid-t.json", root, ...files, stride: 50, now });
  const ledger = readFileSync(files.ledgerFile, "utf8");
  const fams = readFileSync(files.familiesFile, "utf8");
  const changed = { ...panels, P7: { ...panels.P7!, members: panels.P7!.members.map((m) => ({ ...m, excess: Float64Array.from(m.excess, (v) => v * 1.5) })) } };
  await assert.rejects(
    runExploration({ panels: changed, grid: later, gridFile: "research/v2/grid-u.json", root, ...files, stride: 50, now }),
    /re-scored on these panels differs from its ledger line \(did the data change\?\); nothing was run/,
  );
  assert.equal(readFileSync(files.ledgerFile, "utf8"), ledger, "nothing is appended");
  assert.equal(readFileSync(files.familiesFile, "utf8"), fams, "no family line is written");
  // On unchanged data the earlier trials re-score exactly and the family line covers all three.
  const lines: string[] = [];
  const ok = await runExploration({ panels, grid: later, gridFile: "research/v2/grid-u.json", root, ...files, stride: 50, now, log: (l) => lines.push(l) });
  assert.ok(lines.some((l) => /2 earlier trials of families A re-scored and matched/.test(l)), lines.join("\n"));
  assert.equal(ok.families[0].line.trials.length, 3);
});

test("only explore-mode panels are accepted", () => {
  const raw = rawPanel("P7", ["mkt", "smb"], "1960-01", 200, 3);
  const notExplore = { ...raw, mode: "explore" as const, quarantineDigest: "0".repeat(64), heldOut: [], readableFrom: "1960-01", explorationFrom: "1960-01" };
  assert.throws(() => panelState(notExplore), /before 1960-01|readable/);
  const held = explorePanel(rawPanel("P3", ["AUD", "GBP"], "1972-01", 200, 4));
  assert.throws(() => panelState({ ...held, members: [...held.members, { id: "CAD", label: "x", excess: new Float64Array(200).fill(NaN), inputs: {} }] }), /held-out member CAD/);
});

test("synthetic copies keep the shape and replace every value", () => {
  const p = explorePanel(rawPanel("P6", ["energy", "agriculture"], "1960-02", 200, 5));
  const s = syntheticPanel(p, 7);
  assert.deepEqual(s.months, p.months);
  p.members.forEach((m, i) => {
    for (let k = 0; k < p.months.length; k++) {
      assert.equal(Number.isFinite(s.members[i].excess[k]), Number.isFinite(m.excess[k]));
      if (Number.isFinite(m.excess[k])) assert.notEqual(s.members[i].excess[k], m.excess[k]);
    }
  });
  assert.deepEqual([...syntheticPanel(p, 7).members[0].excess], [...s.members[0].excess]);
});

test("commit state: rules must be tracked and unchanged, code committed", () => {
  const fake =
    (status: Record<string, string>, tracked: string[]): Git =>
    (args) => {
      if (args[0] === "rev-parse") return "abc123\n";
      if (args[0] === "ls-files") return tracked.join("\n");
      if (args[0] === "status") return args.slice(4).map((p) => status[p] ?? "").filter(Boolean).join("\n");
      throw new Error(`unexpected git ${args.join(" ")}`);
    };
  const rules = ["research/v2/PROTOCOL.md", "lib/v2/quarantine.ts", "research/v2/grid-1.json"];
  const ok = commitState(rules, ["lib/v2"], fake({}, rules));
  assert.equal(ok.ok, true);
  assert.equal(ok.head, "abc123");
  const dirty = commitState(rules, ["lib/v2"], fake({ "research/v2/PROTOCOL.md": " M research/v2/PROTOCOL.md", "lib/v2": "?? lib/v2/lab/x.ts" }, rules));
  assert.equal(dirty.ok, false);
  assert.deepEqual(dirty.dirtyRules, [" M research/v2/PROTOCOL.md"]);
  assert.deepEqual(dirty.dirtyCode, ["?? lib/v2/lab/x.ts"]);
  const untracked = commitState(rules, [], fake({}, rules.slice(0, 2)));
  assert.deepEqual(untracked.untracked, ["research/v2/grid-1.json"]);
  assert.equal(untracked.ok, false);
});

test("the working ledger must be the committed one with lines appended", async () => {
  const { root, panels, files } = setup();
  await runExploration({ panels, grid: GRID.slice(0, 2), gridFile: "research/v2/grid-t.json", root, ...files, stride: 50, now });
  const text = readFileSync(files.ledgerFile, "utf8");
  const lines = text.split("\n");
  const head = `${lines[0]}\n`;
  const git: Git = (args) => {
    if (args[0] === "show") return args[1].endsWith("trials.jsonl") ? head : (() => { throw new Error("not in HEAD"); })();
    throw new Error("unexpected");
  };
  assert.deepEqual(checkLedgerAgainstHead(files.ledgerFile, "research/v2/trials.jsonl", git), { lines: 2, committed: 1 });
  writeFileSync(files.ledgerFile, text.replace(/"note":"[^"]*"/, '"note":"edited"'));
  assert.throws(() => checkLedgerAgainstHead(files.ledgerFile, "research/v2/trials.jsonl", git), /changed or removed|edited/);
  const fam = readFileSync(files.familiesFile, "utf8");
  const famGit: Git = (args) => (args[0] === "show" ? fam : "");
  assert.deepEqual(checkFamiliesAgainstHead(files.familiesFile, "research/v2/families.jsonl", famGit), { lines: 1 });
  writeFileSync(files.familiesFile, fam.replace('"family":"A"', '"family":"Z"'));
  assert.throws(() => checkFamiliesAgainstHead(files.familiesFile, "research/v2/families.jsonl", famGit), /append-only/);
});

test("static guard: the runner reads panels only through the explore-mode loader", () => {
  const src = readFileSync(path.join(HERE, "explore.ts"), "utf8");
  const imports = src.split("\n").filter((l) => l.startsWith("import "));
  const panelImport = imports.find((l) => l.includes("lib/v2/panels/index.ts")) ?? "";
  assert.match(panelImport, /loadExplorePanels/);
  assert.doesNotMatch(panelImport, /buildPanels|explorePanel[,\s}]/);
  const quarantineImport = imports.find((l) => l.includes("lib/v2/quarantine.ts")) ?? "";
  assert.doesNotMatch(quarantineImport, /[{,\s]quarantine[,\s}]|frozenConfigHash/);
  for (const l of imports) assert.doesNotMatch(l, /sources\/(french|fed|rates|worldbank)\.ts|panels\/(french|curve|commodities)\.ts/, l);
  assert.doesNotMatch(src, /"confirm"/);
});

test("the raw file versions used must be in the committed manifest, with the entry that records their terms (amendment A11)", () => {
  const meta = { retrievedAt: "2026-12-22T00:00:00.000Z", url: "https://example.org/x", licence: "terms" };
  const used = [
    { key: "fed/h10.zip", sha256: "a".repeat(64), bytes: 1, ...meta },
    { key: "french/x.zip", sha256: "b".repeat(64), bytes: 1, ...meta },
  ];
  const manifest = JSON.stringify({ entries: [{ source: "fed", name: "h10.zip", sha256: "a".repeat(64), ...meta, lastSeenAt: "later" }, { source: "french", name: "x.zip", sha256: "c".repeat(64), ...meta }] });
  assert.deepEqual(uncommittedSources(used, "research/v2/manifest.json", () => manifest), ["french/x.zip"]);
  // The same bytes recorded under new terms (a new entry) are uncommitted until that entry is committed.
  const newTerms = [{ ...used[0], licence: "new terms", retrievedAt: "2026-12-23T00:00:00.000Z" }];
  assert.deepEqual(uncommittedSources(newTerms, "research/v2/manifest.json", () => manifest), ["fed/h10.zip"]);
  const none: Git = () => {
    throw new Error("not in HEAD");
  };
  assert.deepEqual(uncommittedSources(used, "research/v2/manifest.json", none), ["fed/h10.zip", "french/x.zip"]);
});

test("A20: grid-2.json declares the new panels' trials, all valid, none already in grid-1, and its report goes to exploration-2.json", () => {
  const read = (f: string) => parseGrid(JSON.parse(readFileSync(path.join(HERE, "..", "..", "research", "v2", f), "utf8")));
  const grid1 = read("grid-1.json");
  const grid2 = read("grid-2.json");
  const avg = { P6: true, P8: true } as Record<string, boolean>;
  const hashes1 = new Set(grid1.map((g) => specHash(trialSpec(g, { id: g.panel, averaged: avg[g.panel] }))));
  for (const g of grid2) assert.ok(!hashes1.has(specHash(trialSpec(g, { id: g.panel, averaged: avg[g.panel] }))), `${g.panel}/${g.signal}/h${g.h} is new`);
  assert.equal(grid2.length, 48);
  assert.deepEqual([...new Set(grid2.map((g) => g.panel))], ["P3", "P8", "P9", "P10", "P11"]);
  assert.deepEqual(
    grid2.filter((g) => g.family === "B").map((g) => `${g.panel}/${g.signal}/${g.event}/h${g.h}`),
    ["P9/trend_12/directional/h1", "P9/trend_12/directional/h3"],
  );
  assert.ok(grid2.filter((g) => g.family === "A").every((g) => g.event === "relative"));
  assert.ok(trialSpec(grid2.find((g) => g.panel === "P8")!, { id: "P8", averaged: true }).extra?.gap === 1, "P8 trials carry the A1 gap");
  assert.equal(explorationFileFor("research/v2/grid-1.json"), EXPLORATION);
  assert.equal(path.basename(explorationFileFor("research/v2/grid-2.json")), "exploration-2.json");
});
