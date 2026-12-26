// Family I, A17's publication-year variants (amendment A33 (g)), in the
// exploration runner (scripts/v2/explore.ts): the spec field and its hash, the
// proposed grid 4 against its entries' ledger lines, the blanked copy of P9 that
// the variants run on and the routing of every trial to its state, the labels,
// the order of Stage 2 and the dry run's pieces. Synthetic panels and temporary
// files only; the committed records are only read.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { monthRange } from "../../lib/regime/months.ts";
import { canonicalJson, parseLedger, readTrials, specHash, type Trial, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { readableSpan } from "../../lib/v2/lab/reality-check.ts";
import { signalLookback } from "../../lib/v2/lab/signals.ts";
import { blankBeforePublicationYear } from "../../lib/v2/panels/anomalies.ts";
import { explorePanel, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Panel } from "../../lib/v2/types.ts";
import {
  A24_ABOUT,
  A33_ABOUT,
  A33_FAMILIES,
  A33_G_ENTRIES,
  A33_NOT_CONFIRMED_NOTE,
  A33_ORDER_FILES,
  a33DataProblems,
  a33GridProblems,
  a33OrderProblems,
  a33RunOnceProblems,
  BLANK_PUBLICATION_YEAR,
  blankBeforeOf,
  checkVariantRun,
  dryRunPanels,
  dryRunSeeds,
  evaluateTrial,
  explorationAbout,
  explorationFileFor,
  familyPStatus,
  finishGrid4Run,
  forecastSpecOf,
  NOT_CONFIRMED_FAMILIES,
  NOT_CONFIRMED_NOTE,
  P_AS_SPECIFIED,
  P_REPORTED_ONLY_A33,
  P_UNCALIBRATED,
  panelsNeeded,
  panelState,
  parseFamilyLines,
  parseGrid,
  POST_HOC_A24_LABEL,
  POST_HOC_A33_LABEL,
  PUBLICATION_YEAR_FAMILIES,
  publicationYearState,
  publicationYearVariant,
  realityTrial,
  rng,
  runExploration,
  shortlistStatus,
  startGrid4Run,
  syntheticPanel,
  trialSpec,
  type Git,
  type GridTrial,
  type RunOnceOptions,
} from "./explore.ts";
import { laterStepProblems } from "./a33-order.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

// The proposed research/v2/grid-4.json, exactly (a fixture here: the grid file is committed by the lead).
const GRID4 = `{
 "about": "Fourth trial grid of the Signals v2 lab (research/v2/PROTOCOL.md amendment A33 (g)), declared before any of its trials runs. It runs once, from the raw files its entries ran on, after a dry run on synthetic panels (A30) and after (e)'s diagnostics and B's and F's calibrations are committed (A33's order of Stage 2, step 3). Family I is post hoc (A33): A33 was written after every result of grids 1 to 3, A21's step-down and the short list had been seen. Its trials are A17's publication-year variants of the short list's P9 entries: entry 1, family A's mom_1_12, relative, h = 3 (spec hash 7495a0e05e7c...); entry 4, family B's trend_12, directional, h = 3 (8383b86cd46d...); entry 5, family B's trend_12, directional, h = 1 (87e3580bad64...). Each is its entry's spec in family I with blankBefore \\"publication-year\\": each P9 member's excess returns are blanked in every month before January of its paper's publication year, the Year column of SignalDoc.csv, the only column read for it. A member without a valid year (the lab's check: an integer from 1900 to the current year; the protocol names no range) stops the run before any trial is ledgered. The panel, its members and its quarantine digest are P9's; crossSectional takes its default. Family I is reported only and never short-listed; its reality-check p is reported, labelled uncalibrated because family I holds directional trials, and decides nothing. Families A and B are not re-scored: their lines, A21's step-down basis and B's calibration trials stay as they are.",
 "trials": [
  {
   "family": "I",
   "panel": "P9",
   "signal": "mom_1_12",
   "event": "relative",
   "h": 3,
   "blankBefore": "publication-year"
  },
  {
   "family": "I",
   "panel": "P9",
   "signal": "trend_12",
   "event": "directional",
   "h": 3,
   "blankBefore": "publication-year"
  },
  {
   "family": "I",
   "panel": "P9",
   "signal": "trend_12",
   "event": "directional",
   "h": 1,
   "blankBefore": "publication-year"
  }
 ]
}
`;

/** The ledger spec hashes of A33's entries 1, 4 and 5, in grid 4's order. */
const ENTRIES = [
  "7495a0e05e7cba705e68fb803153e9c777284e42af61619d1a4e1b30e5581565",
  "8383b86cd46dca26d9a1f6d9c7e644905ede832234c84726f47694a168beac9b",
  "87e3580bad64b00ddfa2912e48b5036de39a409b40ec2b0094099dfa66aacfad",
];

/** The grids whose runs wrote the ledger's first 122 lines, before A33. */
const GRIDS_1_TO_3 = ["research/v2/grid-1.json", "research/v2/grid-2.json", "research/v2/grid-3.json"];
/** Family I's grid (A33 (g)): the lead commits it from GRID4, and its one run appends three lines. Tests here hold before and after that run. */
const GRID4_FILE = "research/v2/grid-4.json";

/** A grid file's text as the committed grids are written: one-space indent, non-ASCII escaped (Python's json.dumps(indent=1)), a final newline. */
const gridText = (o: unknown) => `${JSON.stringify(o, null, 1).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;

/** How the committed grids' panels shape a spec (the gap): A1's averages on P6, P8 and P13, A27's publication gaps on P12 and P13. */
const SHAPE: Record<string, Pick<Panel, "averaged" | "publicationGap">> = { P6: { averaged: true }, P8: { averaged: true }, P12: { publicationGap: 2 }, P13: { averaged: true, publicationGap: 2 } };
const shapeOf = (g: GridTrial) => ({ id: g.panel, ...SHAPE[g.panel] });

const IDS = Array.from({ length: 40 }, (_, j) => `Syn${String(j + 1).padStart(3, "0")}`);

/**
 * An explore-mode synthetic P9 (P9's id, its member holdout and window): 1960-01 .. 1999-12, each member's
 * excess a persistent drift plus noise, and a publication year from 1966 to 1985 unless `years` says otherwise.
 */
function p9(years: (id: string, j: number) => number | undefined = (_, j) => 1966 + (j % 20), seed = 5): ExplorePanel {
  const months = monthRange("1960-01", "1999-12");
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const members = IDS.map((id, j) => {
    const excess = new Float64Array(months.length);
    let mu = 0;
    for (let t = 0; t < months.length; t++) {
      mu = 0.97 * mu + 0.004 * normal();
      excess[t] = mu + 0.02 * normal();
    }
    const y = years(id, j);
    return { id, label: id, excess, inputs: {}, ...(y === undefined ? {} : { publicationYear: y }) };
  });
  return explorePanel({ id: "P9", label: "synthetic P9", months, basis: "synthetic P9", sources: [], members, averaged: false });
}

function sandbox(grid: GridTrial[]) {
  const root = mkdtempSync(path.join(tmpdir(), "v2-a33-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  writeFileSync(path.join(root, "research", "v2", "grid-i.json"), JSON.stringify({ trials: grid }));
  return {
    root,
    gridFile: "research/v2/grid-i.json",
    ledgerFile: path.join(root, "research", "v2", "trials.jsonl"),
    familiesFile: path.join(root, "research", "v2", "families.jsonl"),
    outFile: path.join(root, "research", "v2", "exploration-i.json"),
  };
}

let clock = Date.parse("2026-12-23T00:00:00Z");
const now = () => new Date((clock += 1000));
const same = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));
const GRID4_TRIALS = () => parseGrid(JSON.parse(GRID4));
/** The entry a variant blanks: the same trial in the entry's family, without the field. */
const entryOf = (g: GridTrial): GridTrial => ({ family: g.event === "relative" ? "A" : "B", panel: g.panel, signal: g.signal, event: g.event, h: g.h });

test("labels: families H and I are post hoc (A33) and reported only; family I has a p label of its own; no other family's label changes", () => {
  assert.deepEqual(A33_FAMILIES, ["H", "I"]);
  assert.deepEqual(PUBLICATION_YEAR_FAMILIES, ["I"]);
  assert.equal(POST_HOC_A33_LABEL, "post hoc (A33)");
  const protocol = read("research/v2/PROTOCOL.md");
  assert.ok(protocol.includes("post hoc (A33)"), 'PROTOCOL.md has the exact text "post hoc (A33)"');
  assert.ok(protocol.includes(`carries the label "${POST_HOC_A33_LABEL}", a constant in \`scripts/v2/explore.ts\` beside \`POST_HOC_A24_LABEL\``));
  assert.notEqual(POST_HOC_A33_LABEL, POST_HOC_A24_LABEL);
  for (const f of A33_FAMILIES) assert.ok(NOT_CONFIRMED_FAMILIES.includes(f), f);
  assert.equal(P_REPORTED_ONLY_A33, "uncalibrated (reported only, A33)");
  assert.equal(familyPStatus("I", ["relative"]), P_REPORTED_ONLY_A33);
  assert.equal(familyPStatus("I", ["relative", "directional", "directional"]), P_REPORTED_ONLY_A33);
  // Every other family keeps its label.
  assert.equal(familyPStatus("A", ["relative"]), P_AS_SPECIFIED);
  assert.equal(familyPStatus("C", ["relative"]), P_AS_SPECIFIED);
  assert.equal(familyPStatus("A", ["relative", "directional"]), P_UNCALIBRATED);
  for (const f of ["B", "D", "E", "F", "G"]) assert.equal(familyPStatus(f, ["relative"]), P_UNCALIBRATED, f);
  assert.equal(A33_NOT_CONFIRMED_NOTE, "post hoc (A33); reported, not confirmed (protocol amendment A33 (g)): never short-listed");
  assert.notEqual(A33_NOT_CONFIRMED_NOTE, NOT_CONFIRMED_NOTE);
  assert.deepEqual(shortlistStatus("I"), { provisional: false, note: null });
  assert.ok(A33_ABOUT.startsWith(` Family I is ${POST_HOC_A33_LABEL}: `));
  assert.ok(A33_ABOUT.includes(`"${P_REPORTED_ONLY_A33}" and decides nothing`));
  assert.ok(A33_ABOUT.includes("never short-listed"));
});

test("the spec field: blankBefore \"publication-year\" in family I on P9 only, in spec.extra only when given; forecastSpecOf accepts it there and nowhere else", () => {
  const g: GridTrial = { family: "I", panel: "P9", signal: "mom_1_12", event: "relative", h: 3, blankBefore: BLANK_PUBLICATION_YEAR };
  const spec = trialSpec(g);
  assert.deepEqual(spec.extra, { crossSectional: true, blankBefore: "publication-year" });
  assert.equal(blankBeforeOf(spec), BLANK_PUBLICATION_YEAR);
  const { blankBefore: _b, ...plain } = g;
  assert.deepEqual(trialSpec(plain).extra, { crossSectional: true });
  assert.ok(!("blankBefore" in trialSpec(plain).extra!));
  assert.equal(blankBeforeOf(trialSpec(plain)), null);
  // forecastSpecOf: the same forecast settings as the entry's; the blanking lives in the panel state.
  assert.deepEqual(forecastSpecOf(spec), forecastSpecOf(trialSpec(entryOf(g))));
  const dir: GridTrial = { ...g, signal: "trend_12", event: "directional" };
  assert.deepEqual(trialSpec(dir).extra, { crossSectional: false, zStandardise: "own-expanding-36", blankBefore: "publication-year" });
  assert.deepEqual(forecastSpecOf(trialSpec(dir)), forecastSpecOf(trialSpec(entryOf(dir))));
  assert.throws(() => forecastSpecOf({ ...spec, extra: { ...spec.extra, blankBefore: "paper-year" } }), /spec\.extra\.blankBefore must be "publication-year"/);
  assert.throws(() => forecastSpecOf({ ...spec, extra: { ...spec.extra, blankBefore: true } }), /spec\.extra\.blankBefore must be "publication-year"/);
  for (const panel of ["P7", "P12", "P8"] as const) assert.throws(() => forecastSpecOf({ ...spec, panel }), /blankBefore applies only to P9's trials/, panel);
  assert.throws(() => forecastSpecOf({ ...spec, extra: { ...spec.extra, lag: 2 } }), /unknown spec\.extra fields lag/);

  // The grid check.
  assert.equal(parseGrid({ trials: [g] })[0].blankBefore, BLANK_PUBLICATION_YEAR);
  assert.equal("blankBefore" in parseGrid({ trials: [entryOf(g)] })[0], false);
  assert.throws(() => parseGrid({ trials: [{ ...g, blankBefore: "year" }] }), /grid trial 1: blankBefore must be "publication-year" \(amendment A33 \(g\)\)/);
  assert.throws(() => parseGrid({ trials: [{ ...g, panel: "P7" }] }), /grid trial 1 \(I\/P7\/mom_1_12\/relative\/h3\): explore: spec\.extra\.blankBefore applies only to P9's trials/);
  assert.throws(() => parseGrid({ trials: [plain] }), /family I holds A17's publication-year variants, each with blankBefore "publication-year", and no other family has one/);
  for (const family of ["A", "B", "G"]) assert.throws(() => parseGrid({ trials: [{ ...g, family }] }), /no other family has one/, family);
  assert.throws(() => parseGrid({ trials: [g, g] }), /duplicates grid trial 1/);
  assert.throws(() => parseGrid({ trials: [{ ...g, blank: 1 }] }), /unknown fields blank/);
});

/**
 * The checks this file makes of the ledger, which hold before grid 4's one run and after it: every line's hash is
 * its spec's; grids 1 to 3's 122 lines are the ledger's first (it is append-only), re-derive from their grids and
 * carry no blankBefore; grid 4's lines (none before its run, three after) are its variants, each once, under the P9
 * digest their entries recorded; and family I is grid 4's alone.
 */
function checkLedger(lines: readonly Trial[]): void {
  for (const t of lines) assert.equal(specHash(t.spec), t.specHash, `${t.spec.family}/${t.spec.panel}/${t.spec.signal}/h${t.spec.h}`);
  const old = lines.filter((t) => GRIDS_1_TO_3.includes(t.gridFile ?? ""));
  assert.equal(old.length, 122);
  assert.deepEqual(old, lines.slice(0, 122));
  for (const t of old) {
    assert.equal(blankBeforeOf(t.spec), null);
    assert.ok(!("blankBefore" in (t.spec.extra ?? {})));
    assert.equal(forecastSpecOf(t.spec).event, t.spec.event);
  }
  const byHash = new Map(old.map((t) => [t.specHash, t]));
  const seen = new Set<string>();
  for (const gridFile of GRIDS_1_TO_3) {
    for (const g of parseGrid(JSON.parse(read(gridFile)))) {
      const spec = trialSpec(g, shapeOf(g));
      const t = byHash.get(specHash(spec));
      assert.ok(t, `${gridFile} ${g.family}/${g.panel}/${g.signal}/${g.event}/h${g.h} is in the ledger`);
      assert.deepEqual(spec, t.spec);
      assert.equal(t.gridFile, gridFile);
      seen.add(t.specHash);
    }
  }
  assert.equal(seen.size, old.length);
  // Grid 4 (A33 (g)): each of its lines is one of its three variants, once, with the P9 digest its entry recorded.
  const variants = GRID4_TRIALS().map((g) => trialSpec(g, { id: "P9", averaged: false }));
  const g4 = lines.filter((t) => t.gridFile === GRID4_FILE);
  assert.ok(g4.length <= variants.length, `${g4.length} lines from ${GRID4_FILE}`);
  assert.equal(new Set(g4.map((t) => t.specHash)).size, g4.length);
  for (const t of g4) {
    const k = variants.findIndex((v) => specHash(v) === t.specHash);
    assert.ok(k >= 0, `${GRID4_FILE}'s line ${t.specHash.slice(0, 12)} is one of its variants`);
    assert.deepEqual(t.spec, variants[k]);
    assert.equal(blankBeforeOf(t.spec), BLANK_PUBLICATION_YEAR);
    assert.ok(t.metrics);
    assert.equal(t.quarantineDigest, lines.find((e) => e.specHash === ENTRIES[k])!.quarantineDigest);
  }
  // Family I is grid 4's alone.
  for (const t of lines) if (t.spec.family === "I") assert.equal(t.gridFile, GRID4_FILE);
}

test("every ledger line hashes as before: grids 1 to 3's 122 lines re-derive from their grids without the field, and grid 4's lines (none before its one run, three after) are its variants", () => {
  checkLedger(parseLedger(read("research/v2/trials.jsonl")));
});

test("the ledger checks hold after grid 4's run too: on a copy of the ledger with grid 4's three lines appended, grids 1 to 3's lines are untouched and the new lines are the variants", async () => {
  // The committed ledger before grid 4's lines (all of it until grid 4's one run; its first 122 lines after it), copied,
  // then a run of grid 4 on a synthetic P9 under P9's own digest: the shape of the real run's lines (the metrics are
  // synthetic). Its lines are appended in order, so those before the first grid 4 line keep their prev chain.
  const committed = read("research/v2/trials.jsonl");
  const firstGrid4 = parseLedger(committed).findIndex((t) => t.gridFile === GRID4_FILE);
  const real = firstGrid4 < 0 ? committed : `${committed.split("\n").slice(0, firstGrid4).join("\n")}\n`;
  assert.equal(parseLedger(real).length, 122);
  const p = { ...p9(), quarantineDigest: parseLedger(real).find((t) => t.specHash === ENTRIES[0])!.quarantineDigest };
  const root = mkdtempSync(path.join(tmpdir(), "v2-a33-after-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  writeFileSync(path.join(root, GRID4_FILE), GRID4);
  const files = { ledgerFile: path.join(root, "research", "v2", "trials.jsonl"), familiesFile: path.join(root, "research", "v2", "families.jsonl"), outFile: path.join(root, "research", "v2", "exploration-4.json") };
  writeFileSync(files.ledgerFile, real);
  await runExploration({ panels: { P9: p }, grid: GRID4_TRIALS(), gridFile: GRID4_FILE, root, ...files, stride: 10, now });
  const after = readFileSync(files.ledgerFile, "utf8");
  assert.ok(after.startsWith(real));
  const lines = parseLedger(after);
  assert.equal(lines.length, 125);
  checkLedger(lines);
  assert.deepEqual(
    lines.slice(122).map((t) => [t.gridFile, t.specHash]),
    GRID4_TRIALS().map((g) => [GRID4_FILE, specHash(trialSpec(g, { id: "P9", averaged: false }))]),
  );
  // A33 (g)'s grid check, the dry run's seeds and its panels are as before the run.
  assert.deepEqual(a33GridProblems(GRID4_TRIALS(), lines), []);
  assert.deepEqual(dryRunSeeds(GRID4_TRIALS(), GRID4_FILE, lines, (rel) => parseGrid(JSON.parse(read(rel)))), []);
  assert.deepEqual(panelsNeeded(GRID4_TRIALS(), lines), ["P9"]);
  // And the run's report is the one the run-once guard sees.
  assert.deepEqual(
    a33RunOnceProblems(GRID4_TRIALS(), { gridRel: GRID4_FILE, outFile: files.outFile, rerun: false, resume: true, familyLines: parseFamilyLines(readFileSync(files.familiesFile, "utf8")), workDir: path.join(root, "cache-v2", "grid-4"), root, git: onceGit() }),
    ["exploration-4.json exists (the grid's run has finished)", "--resume continues a run that started, and cache-v2/grid-4/started.json does not exist"],
  );
});

test("grid 4 (proposed): three family I variants of entries 1, 4 and 5, each its entry's ledger spec with family I and the blank field only", () => {
  // Written as the committed grids are.
  for (const f of ["grid-1.json", "grid-2.json", "grid-3.json"]) {
    const text = read(`research/v2/${f}`);
    assert.equal(gridText(JSON.parse(text)), text, f);
    assert.deepEqual(Object.keys(JSON.parse(text)), ["about", "trials"], f);
  }
  assert.equal(gridText(JSON.parse(GRID4)), GRID4);
  assert.ok(/^[\x20-\x7e\n]*$/.test(GRID4), "ASCII only");
  const about = (JSON.parse(GRID4) as { about: string }).about;
  assert.ok(about.includes("post hoc (A33)"));
  for (const h of ENTRIES) assert.ok(about.includes(`${h.slice(0, 12)}...`), h);

  const grid = GRID4_TRIALS();
  assert.deepEqual(
    grid.map((g) => [g.family, g.panel, g.signal, g.event, g.h, g.blankBefore]),
    [
      ["I", "P9", "mom_1_12", "relative", 3, "publication-year"],
      ["I", "P9", "trend_12", "directional", 3, "publication-year"],
      ["I", "P9", "trend_12", "directional", 1, "publication-year"],
    ],
  );
  const ledger = readTrials(path.join(ROOT, "research", "v2", "trials.jsonl"));
  grid.forEach((g, k) => {
    const entry = ledger.filter((t) => t.specHash === ENTRIES[k]);
    assert.equal(entry.length, 1, `entry ${ENTRIES[k].slice(0, 12)} has one ledger line`);
    const e = entry[0];
    assert.ok(e.metrics && e.spec.panel === "P9" && e.gridFile === "research/v2/grid-2.json");
    const variant = trialSpec(g, { id: "P9", averaged: false });
    assert.equal(variant.family, "I");
    assert.equal(variant.extra?.blankBefore, BLANK_PUBLICATION_YEAR);
    // Without the blank field, and in its entry's family, the variant is the entry: same spec, same hash.
    const { blankBefore: _b, ...extra } = variant.extra!;
    const back: TrialSpec = { ...variant, family: e.spec.family, extra };
    assert.deepEqual(back, e.spec);
    assert.equal(specHash(back), e.specHash);
    assert.equal(canonicalJson(back), canonicalJson(e.spec));
    // It is the runner's publicationYearVariant of the entry, and a new trial: in the ledger only as grid 4's own line, once its one run has appended it.
    assert.deepEqual(variant, publicationYearVariant(e.spec));
    assert.equal(specHash(publicationYearVariant(e.spec)), specHash(variant));
    for (const t of ledger.filter((x) => x.specHash === specHash(variant))) assert.equal(t.gridFile, GRID4_FILE);
  });
  const variantHashes = grid.map((g) => specHash(trialSpec(g, { id: "P9", averaged: false })));
  for (const t of ledger.filter((x) => x.spec.family === "I")) assert.ok(t.gridFile === GRID4_FILE && variantHashes.includes(t.specHash), t.specHash);
  // A33 (g)'s record: its report goes to exploration-4.json; the dry run seeds no earlier grid and reads P9 only.
  assert.equal(path.relative(ROOT, explorationFileFor(GRID4_FILE)), path.join("research", "v2", "exploration-4.json"));
  const readGrid = (rel: string) => parseGrid(JSON.parse(read(rel)));
  assert.deepEqual(dryRunSeeds(grid, GRID4_FILE, ledger, readGrid), []);
  assert.deepEqual(panelsNeeded(grid, ledger), ["P9"]);
  assert.deepEqual(dryRunPanels(grid, ledger, []), ["P9"]);
});

/** The checks of research/v2/grid-4.json's text: GRID4 byte for byte, A33 (g)'s grid check passes it, and its trials, with the field removed and their entry's family back, hash to entries 1, 4 and 5. */
function checkGrid4Text(text: string): void {
  assert.equal(text, GRID4);
  const grid = parseGrid(JSON.parse(text));
  const ledger = readTrials(path.join(ROOT, "research", "v2", "trials.jsonl"));
  assert.deepEqual(a33GridProblems(grid, ledger), []);
  assert.equal(grid.length, ENTRIES.length);
  grid.forEach((g, k) => {
    const variant = trialSpec(g, { id: "P9", averaged: false });
    const { blankBefore: _b, ...extra } = variant.extra!;
    const e = ledger.find((t) => t.specHash === ENTRIES[k])!;
    assert.equal(specHash({ ...variant, family: e.spec.family, extra }), ENTRIES[k]);
  });
}

test(
  "the committed research/v2/grid-4.json is this file's fixture byte for byte, and its trials hash back to entries 1, 4 and 5",
  { skip: existsSync(path.join(ROOT, GRID4_FILE)) ? false : `${GRID4_FILE} is not committed yet (the lead commits it from GRID4)` },
  () => checkGrid4Text(read(GRID4_FILE)),
);

test("the check of the committed grid-4.json passes the fixture and refuses a copy with any difference", () => {
  checkGrid4Text(GRID4);
  const parsed = JSON.parse(GRID4) as { about: string; trials: Record<string, unknown>[] };
  const bads = [
    GRID4.replace('"h": 1,', '"h": 2,'),
    GRID4.replace(/\n$/, ""),
    gridText({ ...parsed, about: parsed.about.replace("post hoc (A33)", "post hoc") }),
    gridText({ ...parsed, trials: parsed.trials.slice(0, 2) }),
    gridText({ ...parsed, trials: parsed.trials.map((t, k) => (k === 0 ? { ...t, crossSectional: false } : t)) }),
  ];
  for (const bad of bads) {
    assert.notEqual(bad, GRID4);
    assert.throws(() => checkGrid4Text(bad));
  }
});

test("A33 (g)'s check of the grid: exactly the variants of entries 1, 4 and 5, each once, and no other trial; a grid without family I is not checked", () => {
  assert.deepEqual(A33_G_ENTRIES, ENTRIES);
  const ledger = readTrials(path.join(ROOT, "research", "v2", "trials.jsonl"));
  const grid = GRID4_TRIALS();
  assert.deepEqual(a33GridProblems(grid, ledger), []);
  assert.deepEqual(a33GridProblems([...grid].reverse(), ledger), [], "matched by spec, not by position");
  const entries = "(7495a0e05e7c, 8383b86cd46d, 87e3580bad64)";
  // A family I trial that differs from every variant in one field: another signal and horizon, another horizon, crossSectional false.
  const I = (o: Partial<GridTrial>): GridTrial => ({ ...grid[0], ...o });
  assert.deepEqual(a33GridProblems([...grid, I({ signal: "mom_0_12", h: 1 })], ledger), [`grid trial 4 (I/P9/mom_0_12/relative/h1, blanked before publication-year) is not the publication-year variant of entry 1, 4 or 5 ${entries}`]);
  assert.deepEqual(a33GridProblems([grid[0], { ...grid[1], h: 2 }, grid[2]], ledger), [
    `grid trial 2 (I/P9/trend_12/directional/h2, blanked before publication-year) is not the publication-year variant of entry 1, 4 or 5 ${entries}`,
    "the grid has the publication-year variant of entry 8383b86cd46d 0 times, not once",
  ]);
  const notCs = I({ crossSectional: false });
  assert.notEqual(specHash(trialSpec(notCs)), specHash(trialSpec(grid[0])));
  assert.deepEqual(a33GridProblems([notCs, grid[1], grid[2]], ledger), [
    `grid trial 1 (I/P9/mom_1_12/relative/h3, blanked before publication-year) is not the publication-year variant of entry 1, 4 or 5 ${entries}`,
    "the grid has the publication-year variant of entry 7495a0e05e7c 0 times, not once",
  ]);
  // A missing variant, a repeated one, a trial of another family beside them.
  assert.deepEqual(a33GridProblems(grid.slice(0, 2), ledger), ["the grid has the publication-year variant of entry 87e3580bad64 0 times, not once"]);
  assert.deepEqual(a33GridProblems([...grid, grid[2]], ledger), ["the grid has the publication-year variant of entry 87e3580bad64 2 times, not once"]);
  assert.deepEqual(a33GridProblems([...grid, entryOf(grid[0])], ledger), [`grid trial 4 (A/P9/mom_1_12/relative/h3) is not the publication-year variant of entry 1, 4 or 5 ${entries}`]);
  // An entry the ledger lacks.
  assert.deepEqual(
    a33GridProblems(
      grid,
      ledger.filter((t) => t.specHash !== ENTRIES[1]),
    ),
    ["entry 8383b86cd46d has no result in the ledger", `grid trial 2 (I/P9/trend_12/directional/h3, blanked before publication-year) is not the publication-year variant of entry 1, 4 or 5 ${entries}`],
  );
  // Any other grid: nothing, and the ledger is not read.
  assert.deepEqual(a33GridProblems([entryOf(grid[0])], null as never), []);
  // publicationYearVariant: the entry's spec in family I with the field, nothing else changed.
  const e = ledger.find((t) => t.specHash === ENTRIES[1])!;
  const v = publicationYearVariant(e.spec);
  assert.deepEqual(v, { ...e.spec, family: "I", extra: { ...e.spec.extra, blankBefore: BLANK_PUBLICATION_YEAR } });
  assert.ok(!("blankBefore" in e.spec.extra!), "the entry's spec is not changed");
});

test("A33 (g)'s data check: a run of family I's grid reads the raw files entries 1, 4 and 5 ran on, as their families.jsonl lines record them", () => {
  const fams = parseFamilyLines(read("research/v2/families.jsonl"));
  const grid = GRID4_TRIALS();
  // The OSAP files that grid 2's family A and B lines (which hold the entries) recorded: P9's two raw files.
  const osap = (fam: string) => fams.filter((l) => l.family === fam && l.gridFile === "research/v2/grid-2.json").pop()!.manifest.filter((m) => m.key.startsWith("osap/"));
  const p9Files = osap("A");
  assert.deepEqual(
    p9Files.map((m) => m.key),
    ["osap/PredictorLSretWide.parquet", "osap/SignalDoc.csv"],
  );
  assert.deepEqual(osap("B"), p9Files);
  assert.deepEqual(a33DataProblems(grid, p9Files, fams), []);
  // Another version of either file refuses, for each entry, naming the line that recorded the entry's version.
  const changed = p9Files.map((m, i) => (i === 1 ? { ...m, sha256: "0".repeat(64) } : m));
  const was = p9Files[1].sha256.slice(0, 12);
  assert.deepEqual(a33DataProblems(grid, changed, fams), [
    `osap/SignalDoc.csv is 000000000000, but family A's line for research/v2/grid-2.json, which holds entry 7495a0e05e7c, read ${was}`,
    `osap/SignalDoc.csv is 000000000000, but family B's line for research/v2/grid-2.json, which holds entry 8383b86cd46d, read ${was}`,
    `osap/SignalDoc.csv is 000000000000, but family B's line for research/v2/grid-2.json, which holds entry 87e3580bad64, read ${was}`,
  ]);
  // A file the entries' runs never read, no file, or no line for an entry.
  assert.match(a33DataProblems(grid, [...p9Files, { key: "nosuch/file.csv", sha256: "1".repeat(64) }], fams).join("; "), /^nosuch\/file\.csv is 111111111111, but family A's line for research\/v2\/grid-2\.json, which holds entry 7495a0e05e7c, did not read it; /);
  assert.deepEqual(a33DataProblems(grid, [], fams), ["the run reads no recorded raw file"]);
  assert.deepEqual(
    a33DataProblems(
      grid,
      p9Files,
      fams.filter((l) => l.family !== "B"),
    ),
    ["no line of families.jsonl holds entry 8383b86cd46d", "no line of families.jsonl holds entry 87e3580bad64"],
  );
  // Any other grid: nothing.
  assert.deepEqual(a33DataProblems([entryOf(grid[0])], changed, fams), []);
});

test("the report's about text: grids 2 and 3's reproduce exactly; family I's grid says B's level was calibrated under A33 (b), not that B's p is uncalibrated and its entries provisional", () => {
  for (const [file, gridFile, families] of [
    ["exploration-2.json", "research/v2/grid-2.json", ["A", "B"]],
    ["exploration-3.json", "research/v2/grid-3.json", ["E", "F"]],
  ] as const) {
    const committed = (JSON.parse(read(`research/v2/${file}`)) as { about: string }).about;
    assert.equal(explorationAbout(gridFile, families), committed, file);
  }
  const was = explorationAbout("research/v2/grid-2.json", ["A", "B"]);
  const about = explorationAbout(GRID4_FILE, ["I"]);
  assert.ok(about.startsWith(`EXPLORATORY results of the Signals v2 lab (research/v2/PROTOCOL.md Stage 2, step 3 of amendment A33's order, with the amendments of sections 8 to 13: A1–A33), written by scripts/v2/explore.ts for ${GRID4_FILE}.`));
  // The two sentences earlier grids' reports carry about B's calibration and A12 are replaced, and nothing else.
  const gone = [
    "The reality-check p of families B and D is uncalibrated until the Stage 2 null-size calibration has run (amendment A5); read each directional trial's net Sharpe against its buy-and-hold book's.",
    "Family B's short-list entries are provisional (amendment A12: its reality-check p is uncalibrated until Stage 2, and an entry becomes binding only if the Stage 2 null-size calibration supports its p): each carries provisional true and a note quoting A12.",
  ];
  const added = [
    "Family B's level was calibrated under amendment A33 (b) before this run (research/v2/b-calibration.json, step 2 of A33's order of Stage 2), and family D's reality-check p is uncalibrated (amendment A5); read each directional trial's net Sharpe against its buy-and-hold book's.",
    "Short-list entries 4 and 5 (family B's P9 trend_12 trials) are binding or removed as research/v2/b-calibration.json records under amendment A33 (b), not as any exploration report marks them.",
  ];
  for (const s of gone) assert.ok(was.includes(s) && !about.includes(s), s);
  for (const s of added) assert.ok(about.includes(s), s);
  const head = (stage: string, amendments: string, gridFile: string) => `(research/v2/PROTOCOL.md ${stage}, with the amendments of ${amendments}), written by scripts/v2/explore.ts for ${gridFile}.`;
  const expected = was
    .replace(head("Stage 1", "sections 8 and 9: A1–A20", "research/v2/grid-2.json"), head("Stage 2, step 3 of amendment A33's order", "sections 8 to 13: A1–A33", GRID4_FILE))
    .replace(gone[0], added[0])
    .replace(gone[1], added[1]);
  assert.equal(about, `${expected}${A33_ABOUT}`);
  // A real run of the grid waits for that record (A33's order).
  assert.ok(A33_ORDER_FILES.includes("research/v2/b-calibration.json"));
  assert.deepEqual(a33OrderProblems(GRID4_TRIALS(), (args) => (args[0] === "ls-files" ? A33_ORDER_FILES.filter((f) => f !== "research/v2/b-calibration.json").join("\n") : "")), ["not committed: research/v2/b-calibration.json"]);
});

test("the blanked state: a copy of P9 with each member's months before January of its year blanked, same months, members and digest, with arrays of its own", () => {
  const p = p9();
  const base = panelState(p);
  const st = publicationYearState(p, 2026);
  assert.equal(st.blankBefore, BLANK_PUBLICATION_YEAR);
  assert.equal(base.blankBefore, undefined);
  assert.equal(st.panel.quarantineDigest, p.quarantineDigest);
  assert.deepEqual(st.panel.months, p.months);
  assert.deepEqual(
    st.panel.members.map((m) => m.id),
    p.members.map((m) => m.id),
  );
  assert.deepEqual([st.from, st.range], [base.from, base.range]);
  assert.notEqual(st.signals, base.signals);
  st.panel.members.forEach((m, i) => {
    assert.notEqual(st.excess[i], base.excess[i]);
    const cut = p.months.findIndex((x) => x >= `${m.publicationYear}-01`);
    for (let t = 0; t < p.months.length; t++) {
      if (t < cut) assert.ok(Number.isNaN(st.excess[i][t]), `${m.id} ${p.months[t]}`);
      else assert.ok(same(st.excess[i][t], base.excess[i][t]), `${m.id} ${p.months[t]}`);
    }
  });
  // The explore-mode panel is untouched: P9's window still starts in 1964.
  assert.equal(p.months[readableSpan(base.excess)[0]], "1964-01");
  const first = Math.min(...p.members.map((m) => m.publicationYear!));
  assert.equal(st.panel.months[readableSpan(st.excess)[0]], `${first}-01`);
  assert.ok(first > 1964);
  // A member without a valid year stops it.
  const first0 = p.members[0].id;
  assert.throws(() => publicationYearState(p9((id) => (id === first0 ? undefined : 1970)), 2026), new RegExp(`1 of ${p.members.length} members have no valid year: ${first0} \\(missing\\)$`));
});

test("scores and outcomes follow the blanking: a variant's score is missing until its window clears the member's year and equals the entry's after; its outcomes are the blanked ones", () => {
  const p = p9();
  const base = panelState(p);
  const st = publicationYearState(p, 2026);
  for (const g of GRID4_TRIALS()) {
    const spec = trialSpec(g, p);
    const ev = evaluateTrial(st, spec);
    const ev0 = evaluateTrial(base, trialSpec(entryOf(g), p));
    const L = signalLookback(g.signal, "P9");
    st.panel.members.forEach((m, i) => {
      const cut = p.months.findIndex((x) => x >= `${m.publicationYear}-01`);
      for (let t = 0; t < p.months.length; t++) {
        if (t < cut + L) assert.ok(Number.isNaN(ev.scores[i][t]), `${g.signal} ${m.id} ${p.months[t]} is not scored`);
        else assert.ok(same(ev.scores[i][t], ev0.scores[i][t]), `${g.signal} ${m.id} ${p.months[t]} is the entry's score`);
      }
    });
    // Fewer member-months are scored, from later on, and the reality check shifts the blanked outcomes.
    assert.ok(ev.forecast.n > 0 && ev.forecast.n < ev0.forecast.n, `${g.signal} h${g.h}: ${ev.forecast.n} vs ${ev0.forecast.n}`);
    assert.ok(ev.forecast.firstMonth! > ev0.forecast.firstMonth!);
    assert.notEqual(ev.forecast.bss, ev0.forecast.bss);
    const rt = realityTrial(st, ev);
    assert.equal(rt.outcomes, st.excess);
    assert.notEqual(rt.outcomes, base.excess);
    // A variant is never evaluated on the unblanked panel, nor an entry on the blanked copy.
    assert.throws(() => evaluateTrial(base, spec), /is a publication-year variant, to be evaluated on publicationYearState's blanked copy \(amendment A33 \(g\)\)/);
    assert.throws(() => evaluateTrial(st, trialSpec(entryOf(g), p)), /is evaluated on the panel itself, not on a copy blanked before "publication-year"/);
    assert.throws(() => realityTrial(base, ev), /is a publication-year variant/);
  }
  // With every year before the calendar nothing is blanked, and a variant scores exactly as its entry.
  const old = p9(() => 1950);
  const stOld = publicationYearState(old, 2026);
  const baseOld = panelState(old);
  for (const g of GRID4_TRIALS()) {
    const a = evaluateTrial(stOld, trialSpec(g, old));
    const b = evaluateTrial(baseOld, trialSpec(entryOf(g), old));
    assert.deepEqual([a.forecast.n, a.forecast.bss, a.book.sharpe, a.book.netSharpe], [b.forecast.n, b.forecast.bss, b.book.sharpe, b.book.netSharpe]);
  }
});

test("a run of grid 4's trials on a synthetic P9: three ledger lines with P9's unblanked digest, one family I line on the blanked copy's calendar, labelled, never short-listed", async () => {
  const grid = GRID4_TRIALS();
  const p = p9();
  const sb = sandbox(grid);
  const { report, families } = await runExploration({ panels: { P9: p }, grid, ...sb, stride: 10, now });
  const lines = parseLedger(readFileSync(sb.ledgerFile, "utf8"));
  assert.equal(lines.length, 3);
  lines.forEach((t, k) => {
    assert.deepEqual(t.spec, trialSpec(grid[k], p));
    assert.equal(t.spec.family, "I");
    assert.equal(t.spec.extra?.blankBefore, BLANK_PUBLICATION_YEAR);
    assert.equal(t.quarantineDigest, p.quarantineDigest);
    assert.equal(t.gridFile, sb.gridFile);
    assert.ok(t.metrics && t.metrics.nForecasts > 0);
  });
  // One family line, family I's only: no other family is re-scored or appended.
  const fam = parseFamilyLines(readFileSync(sb.familiesFile, "utf8"));
  assert.equal(fam.length, 1);
  const line = fam[0];
  assert.equal(line.family, "I");
  assert.deepEqual(line.trials, lines.map((t) => t.specHash));
  assert.deepEqual(line.quarantineDigests, { P9: p.quarantineDigest });
  assert.equal(line.realityCheck.pStatus, P_REPORTED_ONLY_A33);
  assert.ok(line.realityCheck.p !== null);
  // Its calendar is the blanked copy's: from January of the earliest year, not from P9's window start (1964-01).
  const b = blankBeforePublicationYear(p, 2026);
  const [w0, w1] = readableSpan(b.members.map((m) => m.excess));
  const cal = line.realityCheck.calendars;
  assert.equal(cal.length, 1);
  assert.deepEqual([cal[0].panel, cal[0].window, cal[0].L], ["P9", [b.months[w0], b.months[w1]], w1 - w0 + 1]);
  assert.equal(cal[0].window[0], `${Math.min(...p.members.map((m) => m.publicationYear!))}-01`);
  assert.ok(cal[0].window[0] > "1964-01");
  assert.deepEqual(families[0].result.calendars[0].window, [w0, w1]);

  // The report: labelled post hoc (A33), p uncalibrated and deciding nothing, never short-listed.
  assert.deepEqual(Object.keys(report.families), ["I"]);
  assert.equal(report.families.I.label, POST_HOC_A33_LABEL);
  assert.equal(report.families.I.realityCheck.pStatus, P_REPORTED_ONLY_A33);
  assert.equal(report.trials.length, 3);
  for (const t of report.trials) {
    assert.equal(t.family, "I");
    assert.equal(t.label, POST_HOC_A33_LABEL);
    assert.equal(t.blankBefore, BLANK_PUBLICATION_YEAR);
    assert.deepEqual([t.selection.confirmable, t.selection.eligible, t.selection.note, t.selection.familyPStatus], [false, false, A33_NOT_CONFIRMED_NOTE, P_REPORTED_ONLY_A33]);
  }
  assert.ok(
    report.trials.some((t) => t.selection.meetsRule),
    `a variant meets section 1's rule on these data, so its absence from the short list is family I's rule: ${report.trials.map((t) => `${t.signal} h${t.h} bss ${t.forecast.bss} net ${t.book.netSharpe} p ${t.selection.familyP}`).join("; ")}`,
  );
  assert.deepEqual(report.shortlistByRule, []);
  assert.ok(report.about.endsWith(A33_ABOUT));
  assert.ok(!report.about.includes(A24_ABOUT));
  assert.match(report.about, /PROTOCOL\.md Stage 2, step 3 of amendment A33's order, with the amendments of sections 8 to 13: A1–A33\)/);
  assert.equal(report.about, explorationAbout(sb.gridFile, ["I"]));
  assert.ok(report.about.includes("Family B's level was calibrated under amendment A33 (b) before this run") && !report.about.includes("each carries provisional true"));
  // The quarantine record is P9's own, unblanked.
  assert.deepEqual(Object.keys(report.quarantine.panels), ["P9"]);
  assert.equal(report.quarantine.panels.P9.digest, p.quarantineDigest);
  assert.equal(report.quarantine.panels.P9.explorationFrom, "1964-01");
});

test("routing: in one run a family A trial on P9 uses the panel itself and its family I variant the blanked copy; neither changes the other", async () => {
  const p = p9();
  const variant = GRID4_TRIALS()[0];
  const entry = entryOf(variant);
  const alone = sandbox([entry]);
  const r0 = await runExploration({ panels: { P9: p }, grid: [entry], ...alone, stride: 10, now });
  const mixed = sandbox([entry, variant]);
  const r1 = await runExploration({ panels: { P9: p }, grid: [entry, variant], ...mixed, stride: 10, now });
  const [l0, l1] = [parseLedger(readFileSync(alone.ledgerFile, "utf8")), parseLedger(readFileSync(mixed.ledgerFile, "utf8"))];
  assert.equal(l1.length, 2);
  // The entry's line is the same with or without its variant in the run.
  const pick = (t: Trial) => [t.specHash, t.quarantineDigest, t.metrics!.bss, t.metrics!.netSharpe, t.metrics!.nForecasts, t.metrics!.months];
  assert.deepEqual(pick(l1[0]), pick(l0[0]));
  assert.equal(l1[0].spec.family, "A");
  assert.ok(!("blankBefore" in l1[0].spec.extra!));
  assert.equal(l1[1].spec.family, "I");
  assert.equal(l1[1].quarantineDigest, l1[0].quarantineDigest);
  assert.ok(l1[1].metrics!.nForecasts < l1[0].metrics!.nForecasts);
  // Two family lines on two calendars: A's from P9's window, I's from the blanked copy's first readable month.
  const fam = parseFamilyLines(readFileSync(mixed.familiesFile, "utf8"));
  assert.deepEqual(
    fam.map((l) => l.family),
    ["A", "I"],
  );
  assert.deepEqual(fam[0].realityCheck.calendars, parseFamilyLines(readFileSync(alone.familiesFile, "utf8"))[0].realityCheck.calendars);
  assert.equal(fam[0].realityCheck.calendars[0].window[0], "1964-01");
  assert.equal(fam[1].realityCheck.calendars[0].window[0], `${Math.min(...p.members.map((m) => m.publicationYear!))}-01`);
  assert.equal(fam[0].realityCheck.pStatus, P_AS_SPECIFIED);
  assert.equal(fam[1].realityCheck.pStatus, P_REPORTED_ONLY_A33);
  for (const l of fam) assert.deepEqual(l.quarantineDigests, { P9: p.quarantineDigest });
  // The family A trial is reported as before; only the family I trial carries A33's fields.
  const [a, i] = ["A", "I"].map((f) => r1.report.trials.find((t) => t.family === f)!);
  assert.deepEqual(a, r0.report.trials[0]);
  assert.ok(!("label" in a) && !("blankBefore" in a));
  assert.equal(i.label, POST_HOC_A33_LABEL);
  assert.equal(r1.report.families.A.label, undefined);
  assert.ok(r1.report.shortlistByRule.every((t) => t.family !== "I"));
});

test("a member without a valid year stops a variant's run before anything is ledgered", async () => {
  const grid = GRID4_TRIALS();
  const explored = p9().members.map((m) => m.id);
  const last = explored[explored.length - 1];
  for (const years of [(id: string) => (id === last ? undefined : 1970), (id: string) => (id === explored[0] ? NaN : 1970), () => 2027, () => 1899]) {
    const p = p9(years);
    const sb = sandbox(grid);
    await assert.rejects(runExploration({ panels: { P9: p }, grid, ...sb, stride: 10, now }), /P9: the publication-year variant \(amendments A17 and A33 \(g\)\) needs each member's publication year/);
    assert.equal(existsSync(sb.ledgerFile), false);
    assert.equal(existsSync(sb.familiesFile), false);
  }
});

test("the dry run's synthetic copy keeps the years, so its run blanks as the real one would, and the dry run's check of the variants passes it and nothing else", async () => {
  const p = p9();
  const s = syntheticPanel(p, 20261222);
  s.members.forEach((m, i) => assert.equal(m.publicationYear, p.members[i].publicationYear));
  const grid = GRID4_TRIALS();
  const sb = sandbox(grid);
  const r = await runExploration({ panels: { P9: s }, grid, ...sb, stride: 10, now });
  const b = blankBeforePublicationYear(s, 2026);
  const start = b.months[readableSpan(b.members.map((m) => m.excess))[0]];
  assert.equal(r.families[0].line.realityCheck.calendars[0].window[0], start);
  assert.ok(start > s.explorationFrom);
  assert.deepEqual(r.report.shortlistByRule, []);
  // The check the dry run makes (checkVariantRun) passes this run ...
  const lines = checkVariantRun(r.report, r.families, { P9: s }, 2026);
  assert.deepEqual(lines, [`family I (post hoc (A33)): 3 publication-year variants on P9's blanked copy, calendar from ${start} (the unblanked panel's window from 1964-01), p labelled "${P_REPORTED_ONLY_A33}", never short-listed`]);
  // ... and refuses a calendar on the unblanked panel, a missing label, or a panel it cannot blank.
  const onBase = r.families.map((f) => ({ ...f, line: { ...f.line, realityCheck: { ...f.line.realityCheck, calendars: f.line.realityCheck.calendars.map((c) => ({ ...c, window: ["1964-01", c.window[1]] as [string, string] })) } } }));
  assert.throws(() => checkVariantRun(r.report, onBase, { P9: s }, 2026), new RegExp(`family I's P9 calendar does not start at the blanked copy's first readable month, ${start}`));
  const unlabelled = { ...r.report, trials: r.report.trials.map((t, k) => (k === 1 ? { ...t, label: undefined } : t)) };
  assert.throws(() => checkVariantRun(unlabelled, r.families, { P9: s }, 2026), /family I's variants lack the label "post hoc \(A33\)"/);
  assert.throws(() => checkVariantRun(r.report, r.families, {}, 2026), /panel P9 of a publication-year variant is not loaded/);
  assert.throws(() => checkVariantRun(r.report, r.families, { P9: p9((_, j) => (j < 39 ? 1970 : undefined)) }, 2026), /members have no valid year|calendar does not start/);
  // A run without variants has nothing to check.
  const plain = sandbox([entryOf(grid[0])]);
  const r0 = await runExploration({ panels: { P9: s }, grid: [entryOf(grid[0])], ...plain, stride: 10, now });
  assert.deepEqual(checkVariantRun(r0.report, r0.families, { P9: s }, 2026), []);
});

test("A33's order of Stage 2: a grid with a family I trial needs (e)'s diagnostics and B's and F's calibrations committed; other grids never ask", () => {
  assert.deepEqual(A33_ORDER_FILES, ["research/v2/a33-diagnostics.json", "research/v2/b-calibration.json", "research/v2/f-calibration.json"]);
  const protocol = read("research/v2/PROTOCOL.md");
  assert.ok(protocol.includes("`research/v2/a33-diagnostics.json`") && protocol.includes("`research/v2/b-calibration.json`"));
  const calls: string[][] = [];
  const gitWith =
    (tracked: string[], status: string[]): Git =>
    (args) => {
      calls.push(args);
      if (args[0] === "ls-files") return tracked.map((f) => `${f}\n`).join("");
      if (args[0] === "status") return status.map((l) => `${l}\n`).join("");
      throw new Error(`unexpected git ${args.join(" ")}`);
    };
  const grid4 = GRID4_TRIALS();
  const other: GridTrial[] = [{ family: "A", panel: "P9", signal: "mom_1_12", event: "relative", h: 3 }];
  assert.deepEqual(a33OrderProblems(other, gitWith([], [])), []);
  assert.equal(calls.length, 0);
  assert.deepEqual(a33OrderProblems(grid4, gitWith([], [])), A33_ORDER_FILES.map((f) => `not committed: ${f}`));
  for (const c of calls) assert.deepEqual(c.slice(-4), ["--", ...A33_ORDER_FILES]);
  assert.deepEqual(a33OrderProblems(grid4, gitWith(A33_ORDER_FILES, [])), []);
  assert.deepEqual(a33OrderProblems(grid4, gitWith(A33_ORDER_FILES.slice(0, 2), ["?? research/v2/f-calibration.json"])), ["not committed: research/v2/f-calibration.json"]);
  assert.deepEqual(a33OrderProblems(grid4, gitWith(A33_ORDER_FILES, [" M research/v2/b-calibration.json", "A  research/v2/a33-diagnostics.json"])), ["differs from HEAD: research/v2/a33-diagnostics.json", "differs from HEAD: research/v2/b-calibration.json"]);
  // main() refuses a real run out of order before it loads a panel; a dry run reports it.
  const src = read("scripts/v2/explore.ts");
  const main = src.slice(src.indexOf("async function main("), src.indexOf("async function dryRun("));
  assert.match(main, /const order = a33OrderProblems\(grid\);/);
  assert.match(main, /if \(order\.length && !args\.dryRun\) throw new Error\(`refusing to run: \$\{msg\}`\);/);
  assert.match(main, /console\.log\(order\.length \? `order: a real run would be REFUSED now: \$\{msg\}`/);
  assert.ok(main.indexOf("a33OrderProblems(grid)") > 0 && main.indexOf("a33OrderProblems(grid)") < main.indexOf("loadExplorePanels("));
  // The same for A33 (g)'s grid check, before any panel is loaded, and its data check, before the dry run or the run.
  assert.match(main, /const familyI = grid\.some\(\(g\) => PUBLICATION_YEAR_FAMILIES\.includes\(g\.family\)\);\n  if \(familyI\) \{\n    const order = a33OrderProblems\(grid\);/);
  assert.match(main, /const variants = a33GridProblems\(grid, ledgerNow\);/);
  assert.match(main, /if \(variants\.length && !args\.dryRun\) throw new Error\(`refusing to run: \$\{vmsg\}`\);/);
  assert.match(main, /console\.log\(variants\.length \? `trials: a real run would be REFUSED now: \$\{vmsg\}`/);
  assert.ok(main.indexOf("a33GridProblems(grid") > 0 && main.indexOf("a33GridProblems(grid") < main.indexOf("loadExplorePanels("));
  assert.match(main, /  if \(familyI\) \{\n    const data = a33DataProblems\(grid, manifest, parseFamilyLines\(readFileSync\(FAMILIES, "utf8"\)\)\);/);
  assert.match(main, /if \(data\.length && !args\.dryRun\) throw new Error\(`refusing to run: \$\{dmsg\}`\);/);
  assert.match(main, /console\.log\(data\.length \? `data: a real run would be REFUSED now: \$\{dmsg\}`/);
  assert.ok(main.indexOf("a33DataProblems(grid") > main.indexOf("const manifest = manifestHashes(loaded);") && main.indexOf("a33DataProblems(grid") < main.indexOf("await dryRun(") && main.indexOf("await dryRun(") < main.indexOf("await runExploration("));
});

/** A git for a33RunOnceProblems: HEAD holds the files in committed, history the ones in history; the working directory is git-ignored unless told otherwise. */
const onceGit =
  (s: { committed?: string[]; history?: string[]; ignored?: boolean } = {}): Git =>
  (args) => {
    if (args[0] === "show") {
      if ((s.committed ?? []).includes(args[1].replace(/^HEAD:/, ""))) return "{}\n";
      throw new Error("fatal: path not in HEAD");
    }
    if (args[0] === "log") return (s.history ?? []).includes(args[args.length - 1]) ? "abc1234\n" : "";
    if (args[0] === "check-ignore") {
      if (s.ignored === false) throw new Error("not ignored");
      return "";
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };

/** A temporary repository root with family I's grid as research/v2/grid-4.json, its report exploration-4.json, and its working directory cache-v2/grid-4 (never .cache). */
function sandbox4(grid: GridTrial[]) {
  const root = mkdtempSync(path.join(tmpdir(), "v2-a33-grid4-"));
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  writeFileSync(path.join(root, GRID4_FILE), JSON.stringify({ trials: grid }));
  return {
    root,
    gridFile: GRID4_FILE,
    ledgerFile: path.join(root, "research", "v2", "trials.jsonl"),
    familiesFile: path.join(root, "research", "v2", "families.jsonl"),
    outFile: path.join(root, "research", "v2", "exploration-4.json"),
    workDir: path.join(root, "cache-v2", "grid-4"),
  };
}

/** a33RunOnceProblems on a sandbox: grid-4, nothing run, nothing committed, no --rerun or --resume, unless told otherwise. */
const onceOf = (sb: ReturnType<typeof sandbox4>, o: Partial<RunOnceOptions> = {}): RunOnceOptions => ({
  gridRel: sb.gridFile,
  outFile: sb.outFile,
  rerun: false,
  resume: false,
  familyLines: existsSync(sb.familiesFile) ? parseFamilyLines(readFileSync(sb.familiesFile, "utf8")) : [],
  workDir: sb.workDir,
  root: sb.root,
  git: onceGit(),
  ...o,
});

test("step 3 runs once (A33's order of Stage 2): a real run of family I's grid refuses another grid file, --rerun, its report existing, committed or in history, a family I line, and its working directory's marks; --resume continues only a run that started and has not finished; other grids are not checked", async () => {
  const grid = GRID4_TRIALS();
  const sb = sandbox4(grid);
  const once = (o: Partial<RunOnceOptions> = {}) => a33RunOnceProblems(grid, onceOf(sb, o));
  assert.deepEqual(once(), []);
  assert.deepEqual(once({ rerun: true }), ["--rerun would append family I's trials again"]);
  assert.deepEqual(once({ git: onceGit({ committed: ["research/v2/exploration-4.json"], history: ["research/v2/exploration-4.json"] }) }), ["exploration-4.json is committed"]);
  // Committed and then removed by a later commit: the run has finished.
  assert.deepEqual(once({ git: onceGit({ history: ["research/v2/exploration-4.json"] }) }), ["research/v2/exploration-4.json is in git history (it was committed and then removed: the grid's run has finished)"]);
  // A copy of the grid (F2): the step would run again from it.
  assert.deepEqual(once({ gridRel: "research/v2/grid-5.json" }), ["family I's grid is research/v2/grid-4.json, not research/v2/grid-5.json (a copy of it would run step 3 again)"]);
  // A family I line: from another grid, or from this one without --resume.
  const line = (gridFile: string) => ({ family: "I", gridFile });
  assert.deepEqual(once({ familyLines: [line("research/v2/grid-5.json")] }), ["families.jsonl holds family I's line from research/v2/grid-5.json (family I's grid runs once)"]);
  assert.deepEqual(once({ familyLines: [{ family: "A", gridFile: "research/v2/grid-5.json" }] }), []);
  assert.deepEqual(once({ familyLines: [line(GRID4_FILE)] }), [`families.jsonl holds family I's line from ${GRID4_FILE}: the grid's run got that far, and only --resume continues it`]);
  // --resume needs the mark of a run that started; the working directory must be git-ignored.
  assert.deepEqual(once({ resume: true }), ["--resume continues a run that started, and cache-v2/grid-4/started.json does not exist"]);
  assert.deepEqual(once({ git: onceGit({ ignored: false }) }), ["cache-v2/grid-4 is not git-ignored (the run's marks must outlive git stash -u and git clean -f)"]);
  // Any other grid keeps --rerun and --resume as before, and git is not asked.
  const noGit: Git = () => {
    throw new Error("git asked");
  };
  assert.deepEqual(a33RunOnceProblems([entryOf(grid[0])], onceOf(sb, { gridRel: "research/v2/grid-5.json", rerun: true, resume: true, familyLines: [line("x")], git: noGit })), []);

  // The marks: started.json, in a directory only this run made, before anything is appended; finished.json after the report.
  // The lock: running.json, which only one run holds, with --resume or without, until the run ends.
  const release = startGrid4Run({ resume: false, head: "abc1234", argv: ["--grid", GRID4_FILE], workDir: sb.workDir, now });
  const started = JSON.parse(readFileSync(path.join(sb.workDir, "started.json"), "utf8")) as { pid: number; startedAt: string; head: string; argv: string[] };
  assert.deepEqual([started.pid, started.head, started.argv], [process.pid, "abc1234", ["--grid", GRID4_FILE]]);
  assert.equal(readFileSync(path.join(sb.workDir, "running.json"), "utf8"), readFileSync(path.join(sb.workDir, "started.json"), "utf8"));
  const named = `pid ${process.pid}, started ${started.startedAt} at commit abc1234`;
  const held = `cache-v2/grid-4/running.json exists: a run of the grid holds it (${named}; a process with that pid is running); if that run stopped, remove the file by hand`;
  assert.throws(() => startGrid4Run({ resume: false, head: "abc1234", argv: [], workDir: sb.workDir }), new RegExp(`^Error: refusing to run: .*grid-4 appeared after the checks \\(${named}\\): another run of the grid started$`));
  assert.throws(() => startGrid4Run({ resume: true, head: "abc1234", argv: [], workDir: sb.workDir }), (e: Error) => e.message.endsWith(`running.json exists: another run of the grid holds it (${named}; a process with that pid is running); if that run stopped, remove the file by hand`));
  assert.deepEqual(once(), [`cache-v2/grid-4 exists: a run of the grid started there (${named}); only --resume continues it`, held]);
  assert.deepEqual(once({ resume: true }), [held]);
  release();
  assert.equal(existsSync(path.join(sb.workDir, "running.json")), false);
  assert.ok(existsSync(path.join(sb.workDir, "started.json")), "the start mark stays");
  assert.deepEqual(once({ resume: true }), []);
  // --resume takes the lock and makes no mark; it needs the start mark.
  const resumedLock = startGrid4Run({ resume: true, head: "def5678", argv: ["--resume"], workDir: sb.workDir, now });
  assert.equal((JSON.parse(readFileSync(path.join(sb.workDir, "running.json"), "utf8")) as { head: string }).head, "def5678");
  assert.equal(JSON.parse(readFileSync(path.join(sb.workDir, "started.json"), "utf8")).head, "abc1234");
  resumedLock();
  assert.throws(() => startGrid4Run({ resume: true, head: "abc1234", argv: [], workDir: path.join(sb.root, "cache-v2", "other") }), /--resume continues a run that started, and started\.json is not in/);
  // A lock another process left (a run stopped by a signal) refuses until it is removed by hand; release never removes another run's lock.
  writeFileSync(path.join(sb.workDir, "running.json"), JSON.stringify({ pid: 999999999, startedAt: "2026-12-23T00:00:00.000Z", head: "abc1234" }));
  assert.deepEqual(once({ resume: true }), ["cache-v2/grid-4/running.json exists: a run of the grid holds it (pid 999999999, started 2026-12-23T00:00:00.000Z at commit abc1234; no process has that pid now); if that run stopped, remove the file by hand"]);
  release();
  assert.ok(existsSync(path.join(sb.workDir, "running.json")));
  rmSync(path.join(sb.workDir, "running.json"));
  assert.deepEqual(once({ resume: true }), []);

  // A crash after the second trial: the report is absent, and --resume completes the run.
  let crashed = false;
  await assert.rejects(
    runExploration({
      panels: { P9: p9() },
      grid,
      ...sb,
      stride: 10,
      now,
      onAppended: (i) => {
        if (i === 1 && !crashed) {
          crashed = true;
          throw new Error("crash after the second trial");
        }
      },
    }),
    /crash after the second trial/,
  );
  assert.equal(parseLedger(readFileSync(sb.ledgerFile, "utf8")).length, 2);
  assert.equal(existsSync(sb.outFile), false);
  assert.deepEqual(once({ resume: true }), []);
  // A crash after family I's line and before the report: --resume does not append the line again, and says so.
  const first: string[] = [];
  await assert.rejects(
    runExploration({
      panels: { P9: p9() },
      grid,
      ...sb,
      stride: 10,
      now,
      resume: true,
      log: (l) => {
        first.push(l);
        if (/^family I: .*summary appended to families\.jsonl/.test(l)) throw new Error("crash after the family line");
      },
    }),
    /crash after the family line/,
  );
  assert.equal(existsSync(sb.outFile), false);
  assert.deepEqual(once(), [`families.jsonl holds family I's line from ${GRID4_FILE}: the grid's run got that far, and only --resume continues it`, `cache-v2/grid-4 exists: a run of the grid started there (${named}); only --resume continues it`]);
  assert.deepEqual(once({ resume: true }), []);
  const logs: string[] = [];
  const resumed = await runExploration({ panels: { P9: p9() }, grid, ...sb, stride: 10, now, resume: true, log: (l) => logs.push(l) });
  assert.deepEqual([resumed.appended, resumed.skipped], [0, 3]);
  assert.ok(logs.some((l) => /^family I: 3 trials, .*, summary already in families\.jsonl \(/.test(l)), logs.join("\n"));
  assert.ok(!logs.some((l) => l.includes("summary appended to")));
  assert.equal(parseFamilyLines(readFileSync(sb.familiesFile, "utf8")).filter((l) => l.family === "I").length, 1);
  finishGrid4Run({ head: "abc1234", appended: resumed.appended, skipped: resumed.skipped, workDir: sb.workDir, now });
  assert.throws(() => finishGrid4Run({ head: "abc1234", appended: 0, skipped: 0, workDir: sb.workDir }), /EEXIST/);
  assert.deepEqual(once({ resume: true }), ["exploration-4.json exists (the grid's run has finished)", "cache-v2/grid-4/finished.json exists (the grid's run has finished)"]);
  // The report removed (uncommitted): finished.json still refuses, with --resume or without.
  rmSync(sb.outFile);
  assert.deepEqual(once({ resume: true }), ["cache-v2/grid-4/finished.json exists (the grid's run has finished)"]);

  // A copy of the grid, with --resume (F2): runExploration refuses a trial another grid ran, before anything is run.
  const copy = "research/v2/grid-5.json";
  writeFileSync(path.join(sb.root, copy), JSON.stringify({ trials: grid }));
  const ledgerBefore = readFileSync(sb.ledgerFile, "utf8");
  const familiesBefore = readFileSync(sb.familiesFile, "utf8");
  const copied = { ...sb, gridFile: copy, outFile: path.join(sb.root, "research", "v2", "exploration-5.json") };
  await assert.rejects(runExploration({ panels: { P9: p9() }, grid, ...copied, stride: 10, now, resume: true }), new RegExp(`^Error: explore: grid trial 1 \\(I/P9/[^)]*\\) is in the ledger from ${GRID4_FILE.replace(/[./]/g, "\\$&")}; --resume continues only this grid's crashed run; nothing was run$`));
  await assert.rejects(runExploration({ panels: { P9: p9() }, grid, ...copied, stride: 10, now }), /grid trial 1 .* is already in the ledger; nothing was run/);
  assert.equal(readFileSync(sb.ledgerFile, "utf8"), ledgerBefore);
  assert.equal(readFileSync(sb.familiesFile, "utf8"), familiesBefore);
  assert.equal(existsSync(copied.outFile), false);
  assert.deepEqual(a33RunOnceProblems(grid, onceOf(sb, { gridRel: copy, outFile: copied.outFile, resume: true })), [
    `family I's grid is ${GRID4_FILE}, not ${copy} (a copy of it would run step 3 again)`,
    `families.jsonl holds family I's line from ${GRID4_FILE} (family I's grid runs once)`,
    "cache-v2/grid-4/finished.json exists (the grid's run has finished)",
  ]);

  // main() refuses a real run before it loads a panel and a dry run reports it; the marks frame the real run only.
  const src = read("scripts/v2/explore.ts");
  const main = src.slice(src.indexOf("async function main("), src.indexOf("async function dryRun("));
  assert.match(main, /const once = a33RunOnceProblems\(grid, \{ gridRel, outFile, rerun: args\.rerun !== null, resume: args\.resume, familyLines \}\);/);
  assert.match(main, /const familyLines = parseFamilyLines\(readFileSync\(FAMILIES, "utf8"\)\);/);
  assert.match(main, /const outFile = explorationFileFor\(gridRel\);/);
  assert.match(main, /if \(once\.length && !args\.dryRun\) throw new Error\(`refusing to run: \$\{omsg\}`\);/);
  assert.match(main, /console\.log\(once\.length \? `run once: a real run would be REFUSED now: \$\{omsg\}`/);
  assert.ok(main.indexOf("a33RunOnceProblems(grid") > 0 && main.indexOf("a33RunOnceProblems(grid") < main.indexOf("loadExplorePanels("));
  assert.ok(main.indexOf("a33RunOnceProblems(grid") < main.indexOf("await runExploration("));
  assert.match(main, /\n  const release = familyI \? startGrid4Run\(\{ resume: args\.resume, head: cs\.head, argv \}\) : \(\) => \{\};\n  let result: ExploreResult;\n  try \{\n    result = await runExploration\(\{/);
  assert.match(main, /\n    \}\);\n    if \(familyI\) finishGrid4Run\(\{ head: cs\.head, appended: result\.appended, skipped: result\.skipped \}\);\n  \} finally \{\n    release\(\);\n  \}\n/);
  assert.ok(main.indexOf("await dryRun(") < main.indexOf("startGrid4Run("), "a dry run returns before the marks");
  assert.equal(main.split("startGrid4Run(").length, 2);
  assert.equal(main.split("finishGrid4Run(").length, 2);
});

test("A33's order for step 3: family H's grid (step 5) having run or started refuses family I's grid; main() refuses a real run and a dry run reports it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-a33-order-"));
  const st = { root, cacheRoot: path.join(root, "cache-v2"), git: onceGit(), trials: [] as { spec: { family: string } }[], lines: [] as { family: string }[] };
  const self = "family I's grid (step 3)";
  assert.deepEqual(laterStepProblems(3, self, st), []);
  assert.deepEqual(laterStepProblems(3, self, { ...st, trials: [{ spec: { family: "H" } }] }), [`family H's grid (A33 (f), step 5) has run or started (the ledger holds its trials): A33's order runs ${self} before it`]);
  assert.deepEqual(laterStepProblems(3, self, { ...st, lines: [{ family: "H" }] }), [`family H's grid (A33 (f), step 5) has run or started (families.jsonl holds its line): A33's order runs ${self} before it`]);
  // Earlier steps' evidence is not a later step's.
  mkdirSync(path.join(st.cacheRoot, "b-calibration"), { recursive: true });
  assert.deepEqual(laterStepProblems(3, self, { ...st, trials: [{ spec: { family: "I" } }, { spec: { family: "A" } }] }), []);
  const src = read("scripts/v2/explore.ts");
  const main = src.slice(src.indexOf("async function main("), src.indexOf("async function dryRun("));
  assert.match(main, /const later = laterStepProblems\(3, "family I's grid \(step 3\)", \{ root: ROOT, cacheRoot: V2_CACHE, git: realGit, trials: ledgerNow, lines: familyLines \}\);/);
  assert.match(main, /if \(later\.length && !args\.dryRun\) throw new Error\(`refusing to run: \$\{lmsg\}`\);/);
  assert.match(main, /console\.log\(later\.length \? `order: a real run would be REFUSED now: \$\{lmsg\}`/);
  assert.ok(main.indexOf("laterStepProblems(3") > main.indexOf("if (familyI) {") && main.indexOf("laterStepProblems(3") < main.indexOf("loadExplorePanels("));
});

test("A33's label list and (g)'s rules are separate: a family listed in A33_FAMILIES for its label (J here, a stand-in: H's grid does not run in explore.ts) gets the label and none of (g)'s rules", async () => {
  assert.deepEqual(PUBLICATION_YEAR_FAMILIES, ["I"]);
  const labelled = A33_FAMILIES as string[];
  labelled.push("J");
  try {
    const h: GridTrial = { family: "J", panel: "P9", signal: "mom_1_12", event: "relative", h: 3 };
    // No blankBefore is asked of it, or allowed.
    assert.equal(parseGrid({ trials: [h] })[0].blankBefore, undefined);
    assert.throws(() => parseGrid({ trials: [{ ...h, blankBefore: BLANK_PUBLICATION_YEAR }] }), /no other family has one/);
    // Its p label and the order, grid, run-once and data checks are not (g)'s.
    assert.equal(familyPStatus("J", ["relative"]), P_AS_SPECIFIED);
    const noGit: Git = () => {
      throw new Error("git asked");
    };
    assert.deepEqual(a33OrderProblems([h], noGit), []);
    assert.deepEqual(a33GridProblems([h], []), []);
    assert.deepEqual(a33RunOnceProblems([h], { gridRel: "research/v2/grid-5.json", outFile: path.join(tmpdir(), "none.json"), rerun: true, resume: true, familyLines: [{ family: "I", gridFile: "x" }], git: noGit }), []);
    assert.deepEqual(a33DataProblems([h], [], []), []);
    // A run labels it post hoc (A33), without (g)'s note, p label or text.
    const sb = sandbox([h]);
    const { report } = await runExploration({ panels: { P9: p9() }, grid: [h], ...sb, stride: 10, now });
    assert.equal(report.families.J.label, POST_HOC_A33_LABEL);
    assert.equal(report.trials[0].label, POST_HOC_A33_LABEL);
    assert.ok(!("blankBefore" in report.trials[0]));
    assert.notEqual(report.trials[0].selection.familyPStatus, P_REPORTED_ONLY_A33);
    assert.notEqual(report.trials[0].selection.note, A33_NOT_CONFIRMED_NOTE);
    assert.ok(!report.about.includes(A33_ABOUT) && !report.about.includes("step 3 of amendment A33's order") && !report.about.includes("A33 (b)"));
    assert.match(report.about, /sections 8 to 13: A1–A33/);
    assert.equal(report.about, explorationAbout(sb.gridFile, ["J"]));
  } finally {
    labelled.pop();
  }
  assert.deepEqual(A33_FAMILIES, ["H", "I"]);
});

test("family H's grid does not run in explore.ts (A33 (f), A34 (c)): parseGrid refuses it and names the script that runs it", () => {
  assert.throws(() => parseGrid({ trials: [{ family: "H", panel: "P9", signal: "mom_1_12", event: "relative", h: 3 }] }), /family H's grid \(the combined book\) runs in scripts\/v2\/combined-book\.ts, not here/);
});

test("static guard: the runner takes only the pure blanking function from P9's module", () => {
  const src = read("scripts/v2/explore.ts");
  const imports = src.split("\n").filter((l) => l.startsWith("import ") && l.includes("lib/v2/panels/anomalies.ts"));
  assert.deepEqual(imports, ['import { blankBeforePublicationYear } from "../../lib/v2/panels/anomalies.ts";']);
});
