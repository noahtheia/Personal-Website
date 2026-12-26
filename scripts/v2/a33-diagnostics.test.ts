// Synthetic tests of A33 (e)'s diagnostics (scripts/v2/a33-diagnostics.ts).
// The ledger and family lines are made by runExploration on synthetic P8, P9
// and P13 panels in a temporary directory: the specs are A33's (so the five
// entries carry their real spec hashes), the returns random, and the family
// lines record invented versions of the raw files the panels list. The
// diagnostics must reproduce every metric, refuse and write nothing on a
// perturbed line or on a raw file the family lines did not record, and refuse
// a second run (even after the record is removed), a dirty tree, a protocol
// without section 13, an unignored cache and unrecorded raw files. Nothing
// here reads the cache or any real panel; the only real files read are the
// committed ledger and protocol.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { Launch } from "./launch.ts";
import { monthRange } from "../../lib/regime/months.ts";
import { forecast } from "../../lib/v2/lab/forecast.ts";
import { appendTrial, parseLedger, readTrials, specHash, type Trial } from "../../lib/v2/lab/ledger.ts";
import { tiltBook } from "../../lib/v2/lab/portfolio.ts";
import { P8_MEMBERS } from "../../lib/v2/panels/commodities.ts";
import { explorePanel, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import { A24_P13_EXPLORE, isHeldOut } from "../../lib/v2/quarantine.ts";
import type { Month, Panel, PanelId } from "../../lib/v2/types.ts";
import {
  A33_ABOUT,
  a33About,
  A33_AUDIT_TRIALS,
  A33_ENTRIES,
  A33_HEADING,
  a33Targets,
  CHECK_FAILED,
  checkA33,
  entryForecastLines,
  familyLineRefusals,
  largestMonthOf,
  laterStepRefusals,
  manifestRefusals,
  POST_HOC_A33_LABEL,
  preflightRefusals,
  rebuild,
  reproduce,
  runA33Diagnostics,
  runA33Main,
  seriesOf,
  trialCounts,
  writeOnce,
  writtenOnceRefusals,
  type A33MainDeps,
  type A33Options,
  type A33Record,
} from "./a33-diagnostics.ts";
import { combinedSpecs } from "./combined-book.ts";
import {
  appendFamilyLine,
  CODE_PATHS,
  evaluateTrial,
  LEDGER,
  panelState,
  parseFamilyLines,
  POST_HOC_A24_LABEL,
  POST_HOC_A33_LABEL as EXPLORE_LABEL,
  RULE_FILES,
  rng,
  runExploration,
  sameNumber,
  trialSpec,
  type Git,
  type GridTrial,
} from "./explore.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- synthetic panels and ledger

const P9_IDS = Array.from({ length: 16 }, (_, k) => `anom${String(k + 1).padStart(2, "0")}`);
const P13_IDS = [...A24_P13_EXPLORE, "FR", "IT", "NL", "ES"];
/** A +100% month planted in one explored P8 member (entry 3's recorded moments point to one, A33 (e)). */
const SPIKE_MONTH: Month = "1990-06";
const SPIKE_MEMBER = P8_MEMBERS.map((m) => m.id).find((id) => !isHeldOut("P8", id))!;

function rawPanel(id: PanelId, ids: readonly string[], start: Month, T: number, seed: number, extra: Partial<Panel> = {}, carry = false): Panel {
  const months = monthRange(start, monthRange(start, "2200-01")[T - 1]);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return {
    id,
    label: `synthetic ${id}`,
    months,
    basis: "synthetic",
    sources: [],
    members: ids.map((m) => ({
      id: m,
      label: m,
      excess: Float64Array.from(months, () => 0.04 * normal()),
      inputs: (carry ? { carry: Float64Array.from(months, () => 0.02 + 0.01 * normal()) } : {}) as Record<string, Float64Array>,
    })),
    ...extra,
  };
}

/** The raw files each synthetic panel lists (the real panels' names) and the invented versions read now, which the base run's family lines record. */
const SOURCE_NAMES: Record<"P8" | "P9" | "P13", string[]> = {
  P8: ["worldbank/CMO-Historical-Data-Monthly.xlsx", "french/F-F_Research_Data_Factors_CSV.zip"],
  P9: ["osap/PredictorLSretWide.parquet", "osap/SignalDoc.csv"],
  P13: ["fred/IRLTLT01AUM156N.csv", "fred/IR3TIB01AUM156N.csv"],
};
const MANIFEST: SourceHash[] = Object.values(SOURCE_NAMES)
  .flat()
  .map((key, k) => ({ key, sha256: createHash("sha256").update(`synthetic ${key}`).digest("hex"), bytes: 100 + k, retrievedAt: "2026-12-01T00:00:00.000Z", url: `https://example.org/${key}`, licence: "synthetic terms" }));
const sourcesOf = (id: keyof typeof SOURCE_NAMES): Panel["sources"] => SOURCE_NAMES[id].map((name) => ({ name, url: `https://example.org/${name}`, licence: "synthetic terms" }));
/** research/v2/manifest.json with these entries, as uncommittedSources reads it from HEAD. */
const manifestJson = (entries: readonly SourceHash[]) => JSON.stringify({ entries: entries.map((m) => ({ source: m.key.slice(0, m.key.indexOf("/")), name: m.key.slice(m.key.indexOf("/") + 1), sha256: m.sha256, retrievedAt: m.retrievedAt, url: m.url, licence: m.licence })) });

function syntheticPanels(): Partial<Record<PanelId, ExplorePanel>> {
  // P8: Pink Sheet members (P8_MEMBERS ids, so its holdout is the real rule's), period averages (A1: gap 1).
  const p8 = rawPanel(
    "P8",
    P8_MEMBERS.map((m) => m.id),
    "1960-01",
    420,
    81,
    { averaged: true, sources: sourcesOf("P8") },
  );
  const spikeAt = p8.months.indexOf(SPIKE_MONTH);
  const spiked = p8.members.find((m) => m.id === SPIKE_MEMBER)!;
  spiked.excess[spikeAt] = 1;
  // A few missing months in another explored member: a held member's missing return counts 0.
  const gappy = p8.members.find((m) => m.id !== SPIKE_MEMBER && !isHeldOut("P8", m.id))!;
  for (const k of [300, 301, 302]) gappy.excess[k] = NaN;
  // P9: month-end returns; P13: period averages published two months later (A27: gap 3, scale lag 2), with carry.
  const p9 = rawPanel("P9", P9_IDS, "1960-01", 420, 91, { sources: sourcesOf("P9") });
  const p13 = rawPanel("P13", P13_IDS, "1964-01", 400, 131, { averaged: true, publicationGap: 2, sources: sourcesOf("P13") }, true);
  return { P8: explorePanel(p8), P9: explorePanel(p9), P13: explorePanel(p13) };
}

/** A33's trials as grid trials: the five entries and grid 2's ten P8 trials. */
const GRID: GridTrial[] = [
  ...["mom_0_12", "mom_0_6", "mom_0_3", "rev_12_60", "combo"].flatMap((signal) => [1, 3].map((h) => ({ family: "A", panel: "P8" as const, signal, event: "relative" as const, h }))),
  { family: "A", panel: "P9", signal: "mom_1_12", event: "relative", h: 3 },
  { family: "F", panel: "P13", signal: "carry", event: "relative", h: 3 },
  { family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 3 },
  { family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 1 },
];

const PANELS = syntheticPanels();
const PROTOCOL_TEXT = `# Signals v2 protocol (synthetic)\n\n${A33_HEADING} (2026-12-23)\n\nA33 ...\n`;

let clock = Date.parse("2026-12-23T00:00:00Z");
const now = () => new Date((clock += 1000));

/** The ledger and family lines, made once by runExploration in a temporary repository. */
const BASE = (async () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-a33-base-"));
  const dir = path.join(root, "research", "v2");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "grid-t.json"), JSON.stringify({ trials: GRID }));
  writeFileSync(path.join(dir, "PROTOCOL.md"), PROTOCOL_TEXT);
  await runExploration({
    panels: PANELS,
    grid: GRID,
    gridFile: "research/v2/grid-t.json",
    root,
    ledgerFile: path.join(dir, "trials.jsonl"),
    familiesFile: path.join(dir, "families.jsonl"),
    outFile: path.join(dir, "exploration-t.json"),
    stride: 60,
    // The family lines record these versions of the panels' raw files.
    meta: { manifest: MANIFEST },
    now,
  });
  return root;
})();

type Env = { root: string; dir: string; ledgerFile: string; familiesFile: string; outFile: string; cacheDir: string; opts: (o?: Partial<A33Options>) => A33Options };

/** A fresh copy of the base repository. The cache directory is not named .cache (the real one is never touched). */
async function fresh(): Promise<Env> {
  const base = await BASE;
  const root = mkdtempSync(path.join(tmpdir(), "v2-a33-"));
  cpSync(path.join(base, "research"), path.join(root, "research"), { recursive: true });
  const dir = path.join(root, "research", "v2");
  const env = {
    root,
    dir,
    ledgerFile: path.join(dir, "trials.jsonl"),
    familiesFile: path.join(dir, "families.jsonl"),
    outFile: path.join(dir, "a33-diagnostics.json"),
    cacheDir: path.join(root, "cache-v2", "a33"),
  };
  return {
    ...env,
    opts: (o = {}) => ({ panels: PANELS, ...env, git: fakeGit(), manifest: MANIFEST, stale: [], now, ...o }),
  };
}

type GitState = { head?: string | null; untracked?: string[]; dirty?: string[]; committed?: Record<string, string>; history?: string[]; ignored?: boolean; calls?: string[][] };

/** A repository whose HEAD has the rule files, the ledger, the code and a manifest recording MANIFEST, clean unless told otherwise; its history touched only the files listed in history. */
function fakeGit(state: GitState = {}): Git {
  const s: GitState = { ...state, committed: { "research/v2/manifest.json": manifestJson(MANIFEST), ...state.committed } };
  return (args) => {
    s.calls?.push(args);
    switch (args[0]) {
      case "rev-parse":
        if (s.head === null) throw new Error("fatal: no HEAD");
        return `${s.head ?? "abc123"}\n`;
      case "ls-files":
        return `${args
          .slice(2)
          .filter((f) => !(s.untracked ?? []).includes(f))
          .join("\n")}\n`;
      case "status": {
        const paths = args.slice(args.indexOf("--") + 1);
        return (s.dirty ?? [])
          .filter((d) => paths.some((p) => d === p || d.startsWith(`${p}/`)))
          .map((d) => ` M ${d}`)
          .join("\n");
      }
      case "show": {
        const text = s.committed?.[args[1].replace(/^HEAD:/, "")];
        if (text === undefined) throw new Error("fatal: path not in HEAD");
        return text;
      }
      case "check-ignore":
        if (s.ignored === false) throw new Error("not ignored");
        return "";
      case "log":
        return (s.history ?? []).includes(args[args.length - 1]) ? `${s.head ?? "abc123"}\n` : "";
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
}

/** Rewrite the ledger with one trial's metrics changed, re-chained so it still parses (appendTrial). */
function perturb(env: Env, hash: string, edit: (m: NonNullable<Trial["metrics"]>) => NonNullable<Trial["metrics"]>): void {
  const trials = parseLedger(readFileSync(env.ledgerFile, "utf8"));
  assert.ok(trials.some((t) => t.specHash === hash), `no ledger line ${hash.slice(0, 12)}`);
  const tmp = `${env.ledgerFile}.new`;
  for (const t of trials) {
    appendTrial(
      { spec: t.spec, quarantineDigest: t.quarantineDigest, gridFile: t.gridFile, metrics: t.specHash === hash ? edit({ ...t.metrics! }) : t.metrics, realityCheck: t.realityCheck, note: t.note, runAt: t.runAt },
      { file: tmp, root: env.root },
    );
  }
  renameSync(tmp, env.ledgerFile);
}

const listing = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);

function assertNothingWritten(env: Env, before: string[]): void {
  assert.deepEqual(listing(env.dir), before, "nothing new in research/v2");
  assert.equal(existsSync(env.outFile), false);
  assert.equal(existsSync(env.cacheDir), false, "no cache file");
  assert.deepEqual(
    listing(env.dir).filter((f) => f.includes(".tmp-")),
    [],
  );
}

// Independent arithmetic for the checks (not the module's).
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
function sharpe(xs: number[]): number {
  const m = sum(xs) / xs.length;
  const sd = Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
  return (m / sd) * Math.sqrt(12);
}
function pearson(x: number[], y: number[]): number {
  const mx = sum(x) / x.length;
  const my = sum(y) / y.length;
  const sxy = sum(x.map((v, k) => (v - mx) * (y[k] - my)));
  return sxy / Math.sqrt(sum(x.map((v) => (v - mx) ** 2)) * sum(y.map((v) => (v - my) ** 2)));
}

// ---------------------------------------------------------------- tests

test("the label is A33's: the constant in explore.ts beside POST_HOC_A24_LABEL (section 13), which the script re-exports and defines nowhere else", () => {
  assert.equal(POST_HOC_A33_LABEL, "post hoc (A33)");
  assert.equal(POST_HOC_A33_LABEL, EXPLORE_LABEL);
  assert.notEqual(POST_HOC_A33_LABEL, POST_HOC_A24_LABEL);
  const protocol = readFileSync(path.join(HERE, "..", "..", "research", "v2", "PROTOCOL.md"), "utf8");
  assert.ok(protocol.includes(`carries the label "${POST_HOC_A33_LABEL}", a constant in \`scripts/v2/explore.ts\` beside \`POST_HOC_A24_LABEL\`, pinned by a test`));
  assert.equal(readFileSync(path.join(HERE, "explore.ts"), "utf8").match(/^export const POST_HOC_A33_LABEL = "post hoc \(A33\)";$/gm)?.length, 1);
  assert.doesNotMatch(readFileSync(path.join(HERE, "a33-diagnostics.ts"), "utf8"), /const POST_HOC_A33_LABEL|"post hoc \(A33\)"/);
  assert.doesNotMatch(readFileSync(path.join(HERE, "..", "..", "lib", "v2", "lab", "diagnostics.ts"), "utf8"), /POST_HOC_A33_LABEL|"post hoc \(A33\)"/);
  // Labelled exploratory with the trial count (section 4) and post hoc (A33).
  const about = a33About({ total: 122, byFamily: { A: 110, B: 6, D: 2, E: 2, F: 2 }, reported: 14 });
  assert.ok(about.startsWith(`Amendment A33 (e) (research/v2/PROTOCOL.md section 13): two diagnostics on exploration data, ${POST_HOC_A33_LABEL}. EXPLORATORY: 14 of the ledger's 122 trials (A 110, B 6, D 2, E 2, F 2) are re-scored and reported here. `));
  assert.ok(about.endsWith(A33_ABOUT));
});

test("the five entries' hashes are the specs A33 names, and the committed ledger holds each once and exactly ten P8 trials", () => {
  const flags: Record<string, Pick<Panel, "id" | "averaged" | "publicationGap">> = { P8: { id: "P8", averaged: true }, P9: { id: "P9", averaged: false }, P13: { id: "P13", averaged: true, publicationGap: 2 } };
  for (const e of A33_ENTRIES) {
    const spec = trialSpec({ family: e.family, panel: e.panel, signal: e.signal, event: e.event, h: e.h }, flags[e.panel]);
    assert.equal(specHash(spec), e.specHash, `entry ${e.entry}`);
    assert.equal(spec.extra?.gap ?? 0, e.gap);
  }
  assert.deepEqual(
    A33_ENTRIES.map((e) => e.entry),
    [1, 2, 3, 4, 5],
  );
  // The committed ledger (a record, not data): the targets the real run will re-score.
  const real = readTrials(LEDGER);
  for (const e of A33_ENTRIES) assert.equal(real.filter((t) => t.specHash === e.specHash).length, 1, `entry ${e.entry} once`);
  const targets = a33Targets(real);
  assert.equal(targets.length, 14);
  assert.equal(targets.filter((t) => t.audit).length, A33_AUDIT_TRIALS);
  assert.deepEqual(
    targets.slice(0, 5).map((t) => t.roles.join(" + ")),
    ["entry 1", "entry 2", "entry 3 + P8 audit", "entry 4", "entry 5"],
  );
  assert.deepEqual(
    targets.map((t) => t.gap),
    [0, 3, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  );
  assert.ok(targets.slice(5).every((t) => t.trial.spec.panel === "P8" && t.roles.join() === "P8 audit"));
  // The trial count the record carries (section 4): grids 1 to 3's families as ledgered; later grids add only families H and I (A33).
  const counts = trialCounts(real, targets.length);
  assert.equal(counts.reported, 14);
  assert.equal(
    counts.total,
    Object.values(counts.byFamily).reduce((a, b) => a + b, 0),
  );
  assert.deepEqual(
    ["A", "B", "D", "E", "F"].map((f) => counts.byFamily[f]),
    [110, 6, 2, 2, 2],
  );
  assert.match(a33About(counts), /\. EXPLORATORY: 14 of the ledger's \d+ trials \(A 110, B 6, D 2, E 2, F 2(, [A-Z] \d+)*\) are re-scored and reported here\. /);
});

test("the trials are refused when an entry is missing, an entry's hash names another spec, or the P8 count differs", () => {
  const real = readTrials(LEDGER);
  assert.throws(() => a33Targets(real.filter((t) => t.specHash !== A33_ENTRIES[1].specHash)), /entry 2 .* has no result line/);
  const swapped = A33_ENTRIES.map((e) => (e.entry === 5 ? { ...e, h: 3 } : e));
  assert.throws(() => a33Targets(real, { entries: swapped }), /entry 5 .* in the ledger, not/);
  assert.throws(() => a33Targets(real, { auditTrials: 9 }), /10 P8 trials, not the 9/);
  // A34 (c): family H's specs carry P9 as a placeholder, so they are on no panel's list.
  const p9 = new Set(real.filter((t) => t.metrics && t.spec.panel === "P9" && t.spec.family !== "H").map((t) => t.specHash)).size;
  const books = combinedSpecs().map((spec): Trial => ({ ...real[0], spec, specHash: specHash(spec) }));
  assert.ok(a33Targets([...real, ...books], { auditPanel: "P9", auditTrials: p9 }).every((t) => t.trial.spec.family !== "H"));
  // Without entry 3's line the P8 audit is short too, and entry 3 is not among its trials.
  const noEntry3 = real.filter((t) => t.specHash !== A33_ENTRIES[2].specHash);
  assert.throws(
    () => a33Targets(noEntry3),
    (e: Error) => /entry 3 \(688ed03bc820\) has no result line/.test(e.message) && /the ledger has 9 P8 trials, not the 10/.test(e.message) && /entry 3 is not among the ledger's P8 trials/.test(e.message),
  );
});

test("A33 (e) on a ledger made by runExploration: every metric reproduces, every book is rebuilt, and the record and cache are written once", async () => {
  const env = await fresh();
  const ledgerBefore = readFileSync(env.ledgerFile);
  const familiesBefore = readFileSync(env.familiesFile);
  const lines: string[] = [];
  const { record, cacheFiles } = runA33Diagnostics(env.opts({ log: (l) => lines.push(l) }));
  // The record as written, once; nothing appended to the ledger or the family lines.
  const written = JSON.parse(readFileSync(env.outFile, "utf8")) as A33Record;
  assert.deepEqual(written, JSON.parse(JSON.stringify(record)));
  assert.deepEqual(readFileSync(env.ledgerFile), ledgerBefore);
  assert.deepEqual(readFileSync(env.familiesFile), familiesBefore);
  assert.deepEqual(
    listing(env.dir).filter((f) => f.includes(".tmp-")),
    [],
  );
  assert.equal(written.status, "exploratory");
  assert.equal(written.label, POST_HOC_A33_LABEL);
  // Exploratory, with the trial count (section 4): every ledger trial by family, and the 14 reported.
  assert.deepEqual(written.trialCounts, { total: 14, byFamily: { A: 11, B: 2, F: 1 }, reported: 14 });
  assert.equal(written.about, a33About(written.trialCounts));
  assert.ok(written.about.includes(`, ${POST_HOC_A33_LABEL}. EXPLORATORY: 14 of the ledger's 14 trials (A 11, B 2, F 1) are re-scored and reported here. `));
  assert.deepEqual(written.git, { head: "abc123", clean: true });
  assert.equal(written.ledger.lines, GRID.length);
  assert.deepEqual(written.manifest, MANIFEST);
  assert.ok(written.checks.some((c) => /the version its family's latest line in families\.jsonl recorded/.test(c)));
  assert.deepEqual(Object.keys(written.panels).sort(), ["P13", "P8", "P9"]);
  for (const id of ["P8", "P9", "P13"] as const) assert.equal(written.panels[id].quarantineDigest, PANELS[id]!.quarantineDigest);

  // Every trial reproduced its ledger line, the entries with their real spec hashes.
  assert.equal(written.reproduction.trials.length, 14);
  assert.ok(written.reproduction.trials.every((t) => t.reproduced && t.largestRelativeDifference <= 1e-10));
  assert.deepEqual(
    written.entries.map((e) => e.specHash),
    A33_ENTRIES.map((e) => e.specHash),
  );
  assert.equal(written.p8Audit.length, 10);
  assert.ok(written.p8Audit.some((a) => a.specHash === A33_ENTRIES[2].specHash));
  assert.ok(!JSON.stringify(written).includes("excessReturn"), "member returns stay in the cache (owner's answer 4)");
  assert.ok(lines.some((l) => /re-scored 14 trials/.test(l)));

  // The cache: each file's SHA-256 is in the record, and no staged copy is left.
  assert.equal(cacheFiles.length, 6);
  assert.equal(written.cache.dir, "cache-v2/a33");
  assert.deepEqual(
    listing(env.cacheDir),
    written.cache.files.map((f) => f.file).sort(),
  );
  for (const f of written.cache.files) {
    const text = readFileSync(path.join(env.cacheDir, f.file), "utf8");
    assert.equal(f.sha256, createHash("sha256").update(text).digest("hex"));
    assert.equal(f.bytes, Buffer.byteLength(text));
  }
  const cache = JSON.parse(readFileSync(path.join(env.cacheDir, "largest-months.json"), "utf8")) as { about: string; label: string; trials: { specHash: string; month: Month; member: string; heldWeight: number; excessReturn: number; contribution: number; grossFromWeightsDiffering: unknown[] }[] };
  assert.equal(cache.label, POST_HOC_A33_LABEL);
  assert.match(cache.about, /, post hoc \(A33\), exploratory \(14 of the ledger's 14 trials re-scored\)\. Kept in the git-ignored cache/);
  assert.equal(cache.trials.length, 14);

  // Each entry, recomputed here on fresh panel states from the ledger's own specs.
  const ledger = readTrials(env.ledgerFile);
  const rowsByEntry = new Map<number, [Month, number, number, number][]>();
  for (const e of written.entries) {
    const t = ledger.find((x) => x.specHash === e.specHash)!;
    const file = JSON.parse(readFileSync(path.join(env.cacheDir, e.series.file), "utf8")) as { about: string; specHash: string; columns: string[]; rows: [Month, number, number, number][] };
    assert.equal(file.about, cache.about);
    assert.equal(file.specHash, e.specHash);
    assert.deepEqual(file.columns, ["month", "gross", "net", "turnover"]);
    assert.equal(e.series.sha256, written.cache.files.find((f) => f.file === e.series.file)!.sha256);
    rowsByEntry.set(e.entry, file.rows);
    const st = panelState(PANELS[t.spec.panel]!);
    const ev = evaluateTrial(st, t.spec);
    assert.equal(file.rows.length, ev.book.n);
    assert.equal(e.series.months, ev.book.n);
    assert.equal(e.series.first, ev.book.firstMonth);
    assert.equal(e.series.last, ev.book.lastMonth);
    const net = file.rows.map((r) => r[2]);
    assert.ok(sameNumber(sharpe(net), t.metrics!.netSharpe!), "the series gives the ledger's net Sharpe");
    assert.ok(sameNumber(sharpe(file.rows.map((r) => r[1])), t.metrics!.grossSharpe!));
    assert.ok(sameNumber(sum(file.rows.map((r) => r[3])) / file.rows.length, t.metrics!.turnover!));
    // The largest month: the largest |gross| of the series (the earliest on a tie), and the net Sharpe without it.
    let k = 0;
    file.rows.forEach((r, j) => {
      if (Math.abs(r[1]) > Math.abs(file.rows[k][1])) k = j;
    });
    assert.equal(e.largestMonth.month, file.rows[k][0]);
    assert.equal(e.largestMonth.gross, file.rows[k][1]);
    assert.ok(sameNumber(e.largestMonth.netSharpeWithoutMonth!, sharpe(net.filter((_, j) => j !== k))));
    assert.equal(e.largestMonth.monthsWithoutMonth, net.length - 1);
    assert.ok(sameNumber(e.largestMonth.netSharpe!, t.metrics!.netSharpe!));
    // The exploration slope and S, C: over the forecasts the ledger counts, with climBrier − brier = 2C − S.
    const fc = forecast(ev.scores, st.excess, ev.fspec, st.panel.months);
    assert.equal(e.explorationSlope.month, st.panel.months[st.panel.months.length - 1]);
    assert.equal(e.explorationSlope.b, fc.b[fc.b.length - 1]);
    assert.equal(e.forecastSC.n, t.metrics!.nForecasts);
    assert.ok(sameNumber(e.forecastSC.climBrierMinusBrier!, t.metrics!.climBrier! - t.metrics!.brier!));
    assert.ok(sameNumber(e.forecastSC.climBrierMinusBrier!, e.forecastSC.twoCMinusS!));
    assert.ok(sameNumber(e.forecastSC.CoverS!, e.forecastSC.C! / e.forecastSC.S!));
  }

  // The correlations of net returns, every pair, over common months.
  assert.deepEqual(
    written.netReturnCorrelations.map((c) => c.entries.join("-")),
    ["1-2", "1-3", "1-4", "1-5", "2-3", "2-4", "2-5", "3-4", "3-5", "4-5"],
  );
  for (const c of written.netReturnCorrelations) {
    const a = new Map(rowsByEntry.get(c.entries[0])!.map((r) => [r[0], r[2]]));
    const common = rowsByEntry.get(c.entries[1])!.filter((r) => a.has(r[0]));
    assert.equal(c.months, common.length);
    assert.ok(c.months > 24, `${c.entries}: ${c.months} common months`);
    assert.ok(sameNumber(c.r!, pearson(common.map((r) => a.get(r[0])!), common.map((r) => r[2]))));
  }
  const e45 = written.netReturnCorrelations.find((c) => c.entries.join("-") === "4-5")!;
  assert.ok(e45.r! > 0.3, `entries 4 and 5 (one signal at two horizons) move together: r = ${e45.r}`);

  // The P8 audit, recomputed here: the largest month, the member behind it (P8_MEMBERS series), the identity.
  for (const a of written.p8Audit) {
    const t = ledger.find((x) => x.specHash === a.specHash)!;
    const st = panelState(PANELS.P8!);
    const ev = evaluateTrial(st, t.spec);
    const fc = forecast(ev.scores, st.excess, ev.fspec, st.panel.months);
    const b = tiltBook(st.prep, { p: fc.p, centre: fc.clim }, { event: "relative", h: t.spec.h, gap: 1, scaleLag: 0, costBp: t.spec.costsBp, range: st.range, months: st.panel.months, keepWeights: true });
    const months = st.panel.months;
    const s = months.indexOf(a.largestMonth.month!);
    for (let q = st.range[0]; q <= st.range[1]; q++) {
      if (!Number.isFinite(b.gross[q])) continue;
      assert.ok(Math.abs(b.gross[q]) < Math.abs(b.gross[s]) || (Math.abs(b.gross[q]) === Math.abs(b.gross[s]) && q >= s), `${a.signal} h${a.h}: ${months[q]} is larger`);
    }
    const i = st.panel.members.findIndex((m) => m.id === a.largestMonth.member);
    const contrib = (j: number) => (b.weights![j][s - 1] !== 0 && Number.isFinite(st.excess[j][s]) ? b.weights![j][s - 1] * st.excess[j][s] : 0);
    for (let j = 0; j < st.panel.members.length; j++) assert.ok(Math.abs(contrib(j)) <= Math.abs(contrib(i)), `member ${st.panel.members[j].id} contributes more`);
    assert.equal(a.largestMonth.heldWeight, b.weights![i][s - 1]);
    assert.equal(a.largestMonth.series, P8_MEMBERS.find((m) => m.id === a.largestMonth.member)!.series);
    assert.ok(a.largestMonth.grossFromWeights.reproduces && a.largestMonth.grossFromWeights.atLargestMonth);
    assert.equal(a.largestMonth.grossFromWeights.note, null);
    assert.deepEqual([a.family, a.event, a.gap], ["A", "relative", 1]);
    assert.equal(a.largestMonth.grossFromWeights.months, ev.book.n);
    const c = cache.trials.find((x) => x.specHash === a.specHash)!;
    assert.equal(c.excessReturn, st.excess[i][s], "the member's excess return is in the cache");
    assert.equal(c.contribution, contrib(i));
    assert.ok(sameNumber(c.heldWeight * c.excessReturn, c.contribution));
    // Left out of the sample, not set to 0.
    const nets: number[] = [];
    for (let q = st.range[0]; q <= st.range[1]; q++) if (Number.isFinite(b.net[q]) && q !== s) nets.push(b.net[q]);
    assert.ok(sameNumber(a.largestMonth.netSharpeWithoutMonth!, sharpe(nets)));
  }
  // The planted +100% month is found, with its member.
  assert.ok(written.p8Audit.some((a) => a.largestMonth.month === SPIKE_MONTH && a.largestMonth.member === SPIKE_MEMBER), JSON.stringify(written.p8Audit.map((a) => [a.largestMonth.month, a.largestMonth.member])));
  assert.ok(ledger.some((t) => t.spec.panel === "P8") && PANELS.P8!.members.some((m) => m.id === SPIKE_MEMBER));

  // A second computation refuses and changes nothing.
  const cacheBefore = written.cache.files.map((f) => readFileSync(path.join(env.cacheDir, f.file), "utf8"));
  assert.throws(() => runA33Diagnostics(env.opts()), /a33-diagnostics\.json exists \(A33 \(e\): it is written once\)/);
  assert.deepEqual(
    written.cache.files.map((f) => readFileSync(path.join(env.cacheDir, f.file), "utf8")),
    cacheBefore,
  );
  assert.deepEqual(JSON.parse(readFileSync(env.outFile, "utf8")), written);
  // Also once the uncommitted record is gone (git stash -u, git clean): the git-ignored cache still holds the first run's files.
  rmSync(env.outFile);
  assert.throws(
    () => runA33Diagnostics(env.opts()),
    (e: Error) => /refusing to run the A33 \(e\) diagnostics/.test(e.message) && /cache-v2\/a33 holds files of an earlier A33 \(e\) computation \(cache-v2\/a33\/entry-1-7495a0e05e7c\.json, .*\) \(A33 \(e\): a second computation refuses; if that run stopped before writing the record, remove the directory by hand/.test(e.message),
  );
  assert.equal(existsSync(env.outFile), false, "no second record");
  assert.deepEqual(
    written.cache.files.map((f) => readFileSync(path.join(env.cacheDir, f.file), "utf8")),
    cacheBefore,
  );
  assert.deepEqual(listing(env.cacheDir), written.cache.files.map((f) => f.file).sort());
});

test("a perturbed ledger line makes the diagnostics refuse and write nothing, wherever the line is and whatever metric differs", async () => {
  const p8Other = readTrials((await fresh()).ledgerFile).find((t) => t.spec.panel === "P8" && t.specHash !== A33_ENTRIES[2].specHash)!;
  const cases: [string, string, (m: NonNullable<Trial["metrics"]>) => NonNullable<Trial["metrics"]>, RegExp][] = [
    ["entry 1's net Sharpe by 1e-7", A33_ENTRIES[0].specHash, (m) => ({ ...m, netSharpe: m.netSharpe! + 1e-7 }), /entry 1 7495a0e05e7c .*: netSharpe: recorded/],
    ["entry 2's BSS by a relative 1e-9", A33_ENTRIES[1].specHash, (m) => ({ ...m, bss: m.bss! * (1 + 1e-9) + 1e-9 }), /entry 2 .*: bss: recorded/],
    ["a P8 audit trial's count of forecasts", p8Other.specHash, (m) => ({ ...m, nForecasts: m.nForecasts + 1 }), /P8 audit .*: nForecasts: recorded/],
    ["entry 4's buy-and-hold net Sharpe", A33_ENTRIES[3].specHash, (m) => ({ ...m, bhNetSharpe: (m.bhNetSharpe ?? 0) - 0.01 }), /entry 4 .*: bhNetSharpe: recorded/],
    ["entry 5's months", A33_ENTRIES[4].specHash, (m) => ({ ...m, months: [m.months![0], "1994-01"] }), /entry 5 .*: months: recorded/],
    ["entry 3's turnover", A33_ENTRIES[2].specHash, (m) => ({ ...m, turnover: m.turnover! * 1.001 }), /entry 3, P8 audit .*: turnover: recorded/],
  ];
  for (const [what, hash, edit, re] of cases) {
    const env = await fresh();
    perturb(env, hash, edit);
    const before = listing(env.dir);
    assert.throws(() => runA33Diagnostics(env.opts()), (e: Error) => /refusing to write: 1 of 14 trials do not reproduce/.test(e.message) && re.test(e.message) && /nothing is written/.test(e.message), what);
    assertNothingWritten(env, before);
    // --check names the failing trial and passes the others, then gives each mismatch with its recorded and recomputed values and what it means (A33 (e)); it writes nothing either.
    const out: string[] = [];
    const r = checkA33({ panels: PANELS, ledgerFile: env.ledgerFile, familiesFile: env.familiesFile, manifest: MANIFEST, log: (l) => out.push(l) });
    assert.equal(r.ok, false);
    assert.equal(out.filter((l) => l.startsWith("FAIL")).length, 1, what);
    assert.equal(out.filter((l) => l.startsWith("PASS")).length, 13);
    const values = out.filter((l) => l.startsWith("  "));
    assert.equal(values.length, 1, what);
    assert.ok(re.test(values[0]) && /: recorded .*, recomputed /.test(values[0]), values[0]);
    assert.equal(out[out.length - 1], CHECK_FAILED);
    assert.match(CHECK_FAILED, /^A33 \(e\): a re-score mismatch, .*Stage 2 stops until an amendment records it/);
    assertNothingWritten(env, before);
  }
  // Below the tolerance (sameNumber, 1e-10) a line still reproduces.
  const env = await fresh();
  perturb(env, A33_ENTRIES[0].specHash, (m) => ({ ...m, netSharpe: m.netSharpe! + 1e-12 }));
  assert.ok(checkA33({ panels: PANELS, ledgerFile: env.ledgerFile, familiesFile: env.familiesFile, manifest: MANIFEST }).ok);
});

test("a trial whose panel has another quarantine digest is refused, and nothing is written", async () => {
  const env = await fresh();
  const before = listing(env.dir);
  const panels = { ...PANELS, P9: { ...PANELS.P9!, quarantineDigest: "0".repeat(64) } };
  assert.throws(() => runA33Diagnostics(env.opts({ panels })), /3 of 14 trials do not reproduce[\s\S]*quarantine digest: the ledger line's/);
  assertNothingWritten(env, before);
  const r = reproduce(panels, a33Targets(readTrials(env.ledgerFile)));
  assert.deepEqual(
    r.rows.filter((x) => !x.ok).map((x) => x.target.roles.join()),
    ["entry 1", "entry 4", "entry 5"],
  );
});

test("--check re-scores every trial and prints only pass or fail and the largest relative difference; it writes nothing", async () => {
  const env = await fresh();
  const before = listing(env.dir);
  const out: string[] = [];
  const r = checkA33({ panels: PANELS, ledgerFile: env.ledgerFile, familiesFile: env.familiesFile, manifest: MANIFEST, log: (l) => out.push(l) });
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 14);
  assert.equal(out.length, 15);
  for (const l of out.slice(0, 14)) assert.match(l, /^PASS (entry \d|P8 audit).* [0-9a-f]{12} .*: largest relative difference (0|\d(\.\d+)?(e-\d+)?)$/, l);
  assert.match(out[14], /^14 of 14 trials reproduce their ledger lines .*nothing was written$/);
  assertNothingWritten(env, before);
});

test("write once: a record that exists or is committed is refused before anything is computed or written", async () => {
  const env = await fresh();
  writeFileSync(env.outFile, "{}\n");
  const before = listing(env.dir);
  assert.throws(() => runA33Diagnostics(env.opts()), /research\/v2\/a33-diagnostics\.json exists/);
  assert.deepEqual(listing(env.dir), before);
  assert.equal(readFileSync(env.outFile, "utf8"), "{}\n");
  assert.equal(existsSync(env.cacheDir), false);

  const env2 = await fresh();
  const before2 = listing(env2.dir);
  const git = fakeGit({ committed: { "research/v2/a33-diagnostics.json": "{}\n" } });
  assert.throws(() => runA33Diagnostics(env2.opts({ git })), /research\/v2\/a33-diagnostics\.json is committed/);
  assertNothingWritten(env2, before2);
});

test("write once without a record: a file an earlier computation left in the cache, or a staged record, is refused before anything is computed, and nothing is replaced", async () => {
  // A run that stopped after a cache file and before its record.
  const env = await fresh();
  mkdirSync(env.cacheDir, { recursive: true });
  writeFileSync(path.join(env.cacheDir, "largest-months.json"), "{}\n");
  const before = listing(env.dir);
  const lines: string[] = [];
  assert.throws(() => runA33Diagnostics(env.opts({ log: (l) => lines.push(l) })), /cache-v2\/a33 holds files of an earlier A33 \(e\) computation \(cache-v2\/a33\/largest-months\.json\) \(A33 \(e\): a second computation refuses; if that run stopped before writing the record, remove the directory by hand and say so in the write-up\)/);
  assert.deepEqual(lines, [], "nothing was re-scored");
  assert.deepEqual(listing(env.dir), before);
  assert.equal(existsSync(env.outFile), false);
  assert.deepEqual(listing(env.cacheDir), ["largest-months.json"]);
  assert.equal(readFileSync(path.join(env.cacheDir, "largest-months.json"), "utf8"), "{}\n");
  // A staged copy of a cache file counts too.
  rmSync(path.join(env.cacheDir, "largest-months.json"));
  writeFileSync(path.join(env.cacheDir, "entry-2-37b330f3a0e3.json.tmp-4242"), "{");
  assert.match(writtenOnceRefusals(env).join("\n"), /holds files of an earlier A33 \(e\) computation \(cache-v2\/a33\/entry-2-37b330f3a0e3\.json\.tmp-4242\)/);
  // An empty cache directory holds nothing written: no refusal.
  rmSync(path.join(env.cacheDir, "entry-2-37b330f3a0e3.json.tmp-4242"));
  assert.deepEqual(writtenOnceRefusals(env), []);

  // A run that stopped while writing its record: the staged copy beside it.
  const env2 = await fresh();
  writeFileSync(`${env2.outFile}.tmp-4242`, "{");
  const before2 = listing(env2.dir);
  assert.throws(() => runA33Diagnostics(env2.opts()), /a staged copy of the record exists \(research\/v2\/a33-diagnostics\.json\.tmp-4242\): an earlier computation stopped while writing it/);
  assert.deepEqual(listing(env2.dir), before2);
  assert.equal(readFileSync(`${env2.outFile}.tmp-4242`, "utf8"), "{");
  assert.equal(existsSync(env2.cacheDir), false);

  // The cache path taken by a file.
  const env3 = await fresh();
  mkdirSync(path.dirname(env3.cacheDir), { recursive: true });
  writeFileSync(env3.cacheDir, "x");
  assert.match(preflightRefusals({ ...env3, git: fakeGit() }).refusals.join("\n"), /cache-v2\/a33 is a file, not the cache directory/);
});

test("write once across history: a record committed and then removed by a later commit is refused, and git that cannot tell refuses too", async () => {
  const env = await fresh();
  const refused = (git: Git) => preflightRefusals({ ...env, git }).refusals;
  assert.deepEqual(refused(fakeGit({ history: ["research/v2/a33-diagnostics.json"] })), ["research/v2/a33-diagnostics.json is in git history (it was committed and then removed; A33 (e): it is written once)"]);
  // Committed at HEAD: one refusal, not two.
  assert.deepEqual(refused(fakeGit({ history: ["research/v2/a33-diagnostics.json"], committed: { "research/v2/a33-diagnostics.json": "{}\n" } })), ["research/v2/a33-diagnostics.json is committed (A33 (e): it is written once)"]);
  const blind = fakeGit();
  const noLog: Git = (args) => {
    if (args[0] === "log") throw new Error("fatal: bad revision\nmore");
    return blind(args);
  };
  assert.match(refused(noLog).join("\n"), /^git cannot tell whether research\/v2\/a33-diagnostics\.json was ever committed \(fatal: bad revision\)$/m);
  const before = listing(env.dir);
  const lines: string[] = [];
  assert.throws(() => runA33Diagnostics(env.opts({ git: fakeGit({ history: ["research/v2/a33-diagnostics.json"] }), log: (l) => lines.push(l) })), /a33-diagnostics\.json is in git history/);
  assert.deepEqual(lines, [], "nothing was re-scored");
  assertNothingWritten(env, before);
});

test("A33's order: a later step that has run or started (its record, in the tree or in history, its working directory, its family's trials or line) refuses the diagnostics, and nothing is written", async () => {
  const order = (s: string) => `${s}: A33's order runs (e)'s diagnostics (step 1) before it`;
  // B's record in the working tree.
  const a = await fresh();
  writeFileSync(path.join(a.dir, "b-calibration.json"), "{}\n");
  assert.deepEqual(preflightRefusals({ ...a, git: fakeGit() }).refusals, [order("B's calibration (A33 (b), step 2) has run or started (research/v2/b-calibration.json exists)")]);
  // F's working directory, empty: a calibration that started.
  const b = await fresh();
  mkdirSync(path.join(b.root, "cache-v2", "f-calibration"), { recursive: true });
  assert.deepEqual(preflightRefusals({ ...b, git: fakeGit() }).refusals, [order("F's calibration (A28, step 2) has run or started (its working directory cache-v2/f-calibration exists)")]);
  // Family I's record in history, and its working directory.
  const c = await fresh();
  mkdirSync(path.join(c.root, "cache-v2", "grid-4"), { recursive: true });
  assert.deepEqual(preflightRefusals({ ...c, git: fakeGit({ history: ["research/v2/exploration-4.json"] }) }).refusals, [order("family I's grid (A33 (g), step 3) has run or started (research/v2/exploration-4.json is in git history (it was committed); its working directory cache-v2/grid-4 exists)")]);
  // A family H line in families.jsonl.
  const d = await fresh();
  const lastB = parseFamilyLines(readFileSync(d.familiesFile, "utf8"))
    .filter((l) => l.family === "B")
    .pop()!;
  const { prev: _prev, ...line } = lastB;
  appendFamilyLine(d.familiesFile, { ...line, family: "H", trials: [] });
  assert.deepEqual(preflightRefusals({ ...d, git: fakeGit() }).refusals, [order("family H's grid (A33 (f), step 5) has run or started (families.jsonl holds its line)")]);
  // A ledger that cannot be read: the order cannot be checked.
  const e = await fresh();
  writeFileSync(e.ledgerFile, "not json\n");
  assert.match(laterStepRefusals(e, fakeGit()).join("\n"), /^A33's order cannot be checked: /);
  // Under any of them a run writes nothing.
  for (const env of [a, b, c, d]) {
    const before = listing(env.dir);
    const git = env === c ? fakeGit({ history: ["research/v2/exploration-4.json"] }) : fakeGit();
    assert.throws(() => runA33Diagnostics(env.opts({ git })), /has run or started/);
    assert.deepEqual(listing(env.dir), before);
    assert.equal(existsSync(env.outFile), false);
    assert.equal(existsSync(env.cacheDir), false);
  }
});

test("the record is written only if HEAD, the rules, the code and the protocol are still as step 1 found them", async () => {
  // HEAD moved while the diagnostics ran.
  const env = await fresh();
  const before = listing(env.dir);
  const base = fakeGit();
  let heads = 0;
  const moving: Git = (args) => (args[0] === "rev-parse" ? `${++heads === 1 ? "abc123" : "def456"}\n` : base(args));
  assert.throws(() => runA33Diagnostics(env.opts({ git: moving })), /refusing to run the A33 \(e\) diagnostics:\n {2}the tree changed while the diagnostics ran \(HEAD moved from abc123 to def456\); nothing was written/);
  assert.equal(heads, 2);
  assertNothingWritten(env, before);
  // The protocol edited while the diagnostics ran (its section 13 kept): the SHA-256 the record would bind is not the file's.
  const env2 = await fresh();
  const before2 = listing(env2.dir);
  const protocol = path.join(env2.dir, "PROTOCOL.md");
  const edit = (l: string) => {
    if (l.startsWith("re-scored ")) writeFileSync(protocol, `${readFileSync(protocol, "utf8")}an edit\n`);
  };
  assert.throws(() => runA33Diagnostics(env2.opts({ log: edit })), /the tree changed while the diagnostics ran \(research\/v2\/PROTOCOL\.md's SHA-256 is not the one step 1 read\); nothing was written/);
  assertNothingWritten(env2, [...before2]);
  // A rule file changed: commitState sees it.
  const env3 = await fresh();
  const before3 = listing(env3.dir);
  let dirty: string[] = [];
  const later: Git = (args) => fakeGit({ dirty })(args);
  const mark = (l: string) => {
    if (l.startsWith("re-scored ")) dirty = ["research/v2/holdout.json"];
  };
  assert.throws(() => runA33Diagnostics(env3.opts({ git: later, log: mark })), /the tree changed while the diagnostics ran \(differs from HEAD: {2}M research\/v2\/holdout\.json\); nothing was written/);
  assertNothingWritten(env3, before3);
});

/** runA33Main's dependencies on a fresh copy: the synthetic panels, no holdout lines, the synthetic manifest, a fake git. */
function mainDeps(env: Env, o: Partial<A33MainDeps> = {}): A33MainDeps & { out: string[] } {
  const out: string[] = [];
  return {
    root: env.root,
    outFile: env.outFile,
    cacheDir: env.cacheDir,
    ledgerFile: env.ledgerFile,
    familiesFile: env.familiesFile,
    git: fakeGit(),
    loadPanels: async () => PANELS,
    checkHoldout: () => [],
    manifestHashes: () => MANIFEST,
    now,
    log: (l) => out.push(l),
    ...o,
    out,
  };
}

test("runA33Main --check re-scores, then reports the refusals a real run would meet now without enforcing them, and writes nothing; the real run refuses on them before any panel is read", async () => {
  const env = await fresh();
  const before = listing(env.dir);
  const ok = mainDeps(env);
  assert.deepEqual(await runA33Main(["--check"], ok), { check: true, refusals: [], status: 0 });
  assert.match(ok.out[0], /^amendment A33 \(e\): .*, --check: re-score only, nothing is written$/);
  assert.equal(ok.out.filter((l) => l.startsWith("PASS ")).length, 14);
  assert.equal(ok.out[ok.out.length - 1], "a real run would not be refused now");
  assertNothingWritten(env, before);
  // B's calibration started, and the record was committed once: reported, not enforced (the re-score still runs).
  mkdirSync(path.join(env.root, "cache-v2", "b-calibration"), { recursive: true });
  const refused = mainDeps(env, { git: fakeGit({ history: ["research/v2/a33-diagnostics.json"] }) });
  const r = await runA33Main(["--check"], refused);
  assert.deepEqual(r.refusals, ["research/v2/a33-diagnostics.json is in git history (it was committed and then removed; A33 (e): it is written once)", "B's calibration (A33 (b), step 2) has run or started (its working directory cache-v2/b-calibration exists): A33's order runs (e)'s diagnostics (step 1) before it"]);
  assert.equal(refused.out.filter((l) => l.startsWith("PASS ")).length, 14);
  assert.equal(refused.out[refused.out.length - 1], `a real run would be REFUSED now:\n  ${r.refusals.join("\n  ")}`);
  // The CLI's status: 2, a no-go though nothing failed (0 when nothing is reported, above; an error exits 1).
  assert.equal(r.status, 2);
  assertNothingWritten(env, before);
  // The manifest's refusals are reported too.
  const unrecorded = mainDeps(env, { git: fakeGit({ committed: { "research/v2/manifest.json": JSON.stringify({ entries: [] }) } }) });
  const u = await runA33Main(["--check"], unrecorded);
  assert.match(u.refusals.join("\n"), /raw file versions the panels read are not in the committed research\/v2\/manifest\.json/);
  assert.equal(u.status, 2);
  // The real run: refused before the panels are read.
  let read = 0;
  const run = mainDeps(env, {
    loadPanels: async () => {
      read++;
      return PANELS;
    },
  });
  await assert.rejects(runA33Main([], run), /refusing to run the A33 \(e\) diagnostics:\n {2}B's calibration \(A33 \(b\), step 2\) has run or started/);
  assert.equal(read, 0);
  assertNothingWritten(env, before);
  await assert.rejects(runA33Main(["--force"], ok), /unknown argument --force/);
});

test("runA33Main runs the diagnostics once on injected panels: the record and the cache written, then a second run refused", async () => {
  const env = await fresh();
  const deps = mainDeps(env);
  assert.deepEqual(await runA33Main([], deps), { check: false, refusals: [], status: 0 });
  const written = JSON.parse(readFileSync(env.outFile, "utf8")) as A33Record;
  assert.equal(written.label, POST_HOC_A33_LABEL);
  assert.equal(written.protocolSha256, createHash("sha256").update(readFileSync(path.join(env.dir, "PROTOCOL.md"))).digest("hex"));
  assert.match(deps.out[deps.out.length - 1], /^done: EXPLORATORY, .*; commit research\/v2\/a33-diagnostics\.json before the owner's section 6 review/);
  assert.ok(listing(env.cacheDir).length > 0);
  await assert.rejects(runA33Main([], mainDeps(env)), /a33-diagnostics\.json exists \(A33 \(e\): it is written once\)/);
  // The CLI is runA33Main with the real dependencies, and exits with its status (0, or 2 when --check reports a refusal),
  // or with 1 on an error, a real run's refusal included.
  const src = readFileSync(path.join(HERE, "a33-diagnostics.ts"), "utf8");
  // scripts/v2/launch.ts runs cli with what it found; started with node directly, its launch is null.
  assert.match(src, /^export async function cli\(argv: string\[\], launch: Launch \| null\): Promise<number> \{\n {2}return \(await runA33Main\(argv, \{ launch \}\)\)\.status;\n\}$/m);
  assert.match(src, /^ {2}cli\(process\.argv\.slice\(2\), null\)\n {4}\.then\(\(status\) => \{\n {6}process\.exitCode = status;\n {4}\}\)\n {4}\.catch\(\(error\) => \{\n {6}console\.error\(error instanceof Error \? error\.message : error\);\n {6}process\.exit\(1\);\n {4}\}\);\n\}\n$/m);
  assert.doesNotMatch(src, /^async function main\(/m);
  // --check after the run: every refusal is reported, with status 2.
  const after = await runA33Main(["--check"], mainDeps(env));
  assert.equal(after.status, 2);
  assert.match(after.refusals[0], /^research\/v2\/a33-diagnostics\.json exists \(A33 \(e\): it is written once\)$/);
});

test("runA33Main binds the tree it found before any panel was read: HEAD moved, a rule or the code changed, or the protocol edited while the panels loaded refuses before anything is re-scored, and nothing is written; else the record names that commit and protocol", async () => {
  /** A real run whose panel load changes the tree: refused before the re-score, with nothing written. */
  const changedWhileLoading = async (o: Partial<A33MainDeps>, change: (env: Env) => void): Promise<string> => {
    const env = await fresh();
    const before = listing(env.dir);
    const deps = mainDeps(env, {
      ...o,
      loadPanels: async () => {
        change(env);
        return PANELS;
      },
    });
    const msg = await runA33Main([], deps).then(
      () => "ran",
      (e: Error) => e.message,
    );
    assert.ok(!deps.out.some((l) => l.startsWith("re-scored ") || l.startsWith("PASS ")), "nothing was re-scored");
    assertNothingWritten(env, before);
    return msg;
  };
  // HEAD moved (a commit, even an unrelated one) while the panels loaded: the tree is clean at the new HEAD, but this
  // process loaded the old one's code, and step 1 binds the commit it started from.
  let moved = false;
  const base = fakeGit();
  const moving: Git = (args) => (args[0] === "rev-parse" ? `${moved ? "def456" : "abc123"}\n` : base(args));
  assert.equal(
    await changedWhileLoading({ git: moving }, () => {
      moved = true;
    }),
    "refusing to run the A33 (e) diagnostics:\n  the tree changed while the panels loaded (HEAD moved from abc123 to def456); nothing was written",
  );
  // A rule file or the code changed and not committed: named as a change while the panels loaded.
  for (const [file, why] of [
    ["research/v2/holdout.json", "differs from HEAD:  M research/v2/holdout.json"],
    ["scripts/v2/a33-diagnostics.ts", "code differs from HEAD:  M scripts/v2/a33-diagnostics.ts"],
  ]) {
    let dirty: string[] = [];
    const later: Git = (args) => fakeGit({ dirty })(args);
    assert.equal(
      await changedWhileLoading({ git: later }, () => {
        dirty = [file];
      }),
      `refusing to run the A33 (e) diagnostics:\n  the tree changed while the panels loaded (${why}); nothing was written`,
      file,
    );
  }
  // The protocol edited (its section 13 kept) while the panels loaded: its SHA-256 is not the one the run started from.
  assert.equal(
    await changedWhileLoading({}, (env) => writeFileSync(path.join(env.dir, "PROTOCOL.md"), `${readFileSync(path.join(env.dir, "PROTOCOL.md"), "utf8")}an edit\n`)),
    "refusing to run the A33 (e) diagnostics:\n  the tree changed while the panels loaded (research/v2/PROTOCOL.md's SHA-256 is not the one step 1 read); nothing was written",
  );
  // Nothing changed: the record names the commit and the protocol the run found before reading any panel.
  const env3 = await fresh();
  const protocolSha = createHash("sha256").update(readFileSync(path.join(env3.dir, "PROTOCOL.md"))).digest("hex");
  await runA33Main([], mainDeps(env3));
  const written = JSON.parse(readFileSync(env3.outFile, "utf8")) as A33Record;
  assert.deepEqual(written.git, { head: "abc123", clean: true });
  assert.equal(written.protocolSha256, protocolSha);
});

test("--check reports a change of the tree while its panels loaded as a real run's refusal (status 2), still re-scores, and writes nothing", async () => {
  const env = await fresh();
  const before = listing(env.dir);
  let moved = false;
  const base = fakeGit();
  const git: Git = (args) => (args[0] === "rev-parse" ? `${moved ? "def456" : "abc123"}\n` : base(args));
  const deps = mainDeps(env, {
    git,
    loadPanels: async () => {
      moved = true;
      return PANELS;
    },
  });
  assert.deepEqual(await runA33Main(["--check"], deps), { check: true, refusals: ["the tree changed while the panels loaded (HEAD moved from abc123 to def456)"], status: 2 });
  assert.equal(deps.out.filter((l) => l.startsWith("PASS ")).length, 14);
  assert.equal(deps.out[deps.out.length - 1], "a real run would be REFUSED now:\n  the tree changed while the panels loaded (HEAD moved from abc123 to def456)");
  assertNothingWritten(env, before);
  // A start that is not clean is the preflight's refusal, reported once, not again as a change.
  const dirty = mainDeps(env, { git: fakeGit({ dirty: ["research/v2/holdout.json"] }) });
  assert.deepEqual((await runA33Main(["--check"], dirty)).refusals, ["differs from HEAD:  M research/v2/holdout.json"]);
  assertNothingWritten(env, before);
});

test("runA33Main binds the code it loaded through its launch: started without scripts/v2/launch.ts, with HEAD moved since the launcher read it, a change under the paths a run binds then, or git unreadable, a real run refuses before any panel is read and --check reports it (status 2); a launch that found the start's commit runs", async () => {
  const env = await fresh();
  const before = listing(env.dir);
  const cases: [Launch | null, string][] = [
    [null, "it was not started through scripts/v2/launch.ts, which reads HEAD before node loads the lab's code (start it with npm run v2:a33-diagnostics)"],
    [{ head: "def456", status: [], error: null }, "HEAD moved while the lab's code loaded (the launcher found def456, the run started from abc123)"],
    [{ head: "abc123", status: ["?? scripts/v2/extra.ts", " M research/v2/holdout.json"], error: null }, "lib, scripts or research/v2 had a change or an untracked file when the run was launched (?? scripts/v2/extra.ts;  M research/v2/holdout.json)"],
    [{ head: null, status: [], error: "spawnSync git ENOENT" }, "the launcher could not read HEAD and the status (spawnSync git ENOENT)"],
  ];
  for (const [launch, why] of cases) {
    let read = 0;
    const run = mainDeps(env, {
      launch,
      loadPanels: async () => {
        read++;
        return PANELS;
      },
    });
    const msg = await runA33Main([], run).then(
      () => "ran",
      (e: Error) => e.message,
    );
    assert.equal(msg, `refusing to run the A33 (e) diagnostics:\n  ${why}`);
    assert.equal(read, 0, "no panel was read");
    assertNothingWritten(env, before);
    const check = mainDeps(env, { launch });
    assert.deepEqual(await runA33Main(["--check"], check), { check: true, refusals: [why], status: 2 });
    assert.equal(check.out.filter((l) => l.startsWith("PASS ")).length, 14);
    assertNothingWritten(env, before);
  }
  // After the preflight's own refusals.
  const dirty = mainDeps(env, { git: fakeGit({ dirty: ["research/v2/holdout.json"] }), launch: { head: "def456", status: [], error: null } });
  await assert.rejects(runA33Main([], dirty), (e: Error) => e.message === "refusing to run the A33 (e) diagnostics:\n  differs from HEAD:  M research/v2/holdout.json\n  HEAD moved while the lab's code loaded (the launcher found def456, the run started from abc123)");
  assertNothingWritten(env, before);
  // A launch that found the start's commit with nothing changed: no refusal, and the run writes its record, naming it.
  const found: Launch = { head: "abc123", status: [], error: null };
  assert.deepEqual(await runA33Main(["--check"], mainDeps(env, { launch: found })), { check: true, refusals: [], status: 0 });
  assert.deepEqual(await runA33Main([], mainDeps(env, { launch: found })), { check: false, refusals: [], status: 0 });
  assert.deepEqual((JSON.parse(readFileSync(env.outFile, "utf8")) as A33Record).git, { head: "abc123", clean: true });
});

test("writeOnce writes a new file whole through a staged copy and never replaces a file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-a33-once-"));
  const file = path.join(dir, "record.json");
  writeOnce(file, "first\n", "record.json");
  assert.equal(readFileSync(file, "utf8"), "first\n");
  assert.deepEqual(readdirSync(dir), ["record.json"], "no staged copy is left");
  // A file that appeared meanwhile (another run) is kept as it is.
  assert.throws(() => writeOnce(file, "second\n", "record.json"), /refusing to run the A33 \(e\) diagnostics:\n {2}record\.json appeared while the diagnostics ran \(A33 \(e\): it is written once\)/);
  assert.equal(readFileSync(file, "utf8"), "first\n");
  assert.deepEqual(readdirSync(dir), ["record.json"]);
});

test("the raw files must be the versions the trials' family lines recorded: another version is refused before anything is re-scored, by the run and by --check, and nothing is written", async () => {
  const env = await fresh();
  const before = listing(env.dir);
  // P9's OSAP file re-fetched and committed to the manifest beside the recorded version: the manifest's own refusals pass.
  const osap = MANIFEST.find((m) => m.key === "osap/PredictorLSretWide.parquet")!;
  const refetched: SourceHash = { ...osap, sha256: "f".repeat(64), retrievedAt: "2026-12-24T00:00:00.000Z" };
  const manifest = MANIFEST.map((m) => (m === osap ? refetched : m));
  const git = fakeGit({ committed: { "research/v2/manifest.json": manifestJson([...MANIFEST, refetched]) } });
  assert.deepEqual(manifestRefusals(manifest, [], git), []);
  const lines: string[] = [];
  assert.throws(
    () => runA33Diagnostics(env.opts({ manifest, git, log: (l) => lines.push(l) })),
    (e: Error) => {
      const shown = e.message.split("\n").slice(1);
      // Entry 1 (family A) and entries 4 and 5 (family B) read P9: one refusal for each family's line.
      assert.deepEqual(shown, [
        `  osap/PredictorLSretWide.parquet (P9) is ffffffffffff, family A's line (research/v2/grid-t.json) recorded ${osap.sha256.slice(0, 12)}; restore the recorded bytes (A33 (e) re-scores the trials on the data they were run on)`,
        `  osap/PredictorLSretWide.parquet (P9) is ffffffffffff, family B's line (research/v2/grid-t.json) recorded ${osap.sha256.slice(0, 12)}; restore the recorded bytes (A33 (e) re-scores the trials on the data they were run on)`,
      ]);
      return /^refusing to run the A33 \(e\) diagnostics:/.test(e.message);
    },
  );
  assert.deepEqual(lines, [], "nothing was re-scored");
  assertNothingWritten(env, before);
  const out: string[] = [];
  assert.throws(() => checkA33({ panels: PANELS, ledgerFile: env.ledgerFile, familiesFile: env.familiesFile, manifest, log: (l) => out.push(l) }), /osap\/PredictorLSretWide\.parquet \(P9\) is ffffffffffff, family A's line/);
  assert.deepEqual(out, [], "--check re-scored nothing");
  assertNothingWritten(env, before);
});

test("familyLineRefusals: a file the family line does not record, a file not read, a panel that lists none, a line that does not cover the trial", async () => {
  const env = await fresh();
  const targets = a33Targets(readTrials(env.ledgerFile));
  assert.deepEqual(familyLineRefusals(targets, PANELS, MANIFEST, env.familiesFile), []);
  // P13 reads a file F's line has no version of.
  const extra = { name: "fred/IRLTLT01DEM156N.csv", url: "https://example.org/x", licence: "synthetic terms" };
  const panels = { ...PANELS, P13: { ...PANELS.P13!, sources: [...PANELS.P13!.sources, extra] } };
  const withExtra = [...MANIFEST, { ...MANIFEST[0], key: extra.name }];
  assert.deepEqual(familyLineRefusals(targets, panels, withExtra, env.familiesFile), ["fred/IRLTLT01DEM156N.csv (P13): family F's line (research/v2/grid-t.json) records no version of it"]);
  assert.deepEqual(familyLineRefusals(targets, panels, MANIFEST, env.familiesFile), ["fred/IRLTLT01DEM156N.csv (P13) is not among the raw file versions read (manifestHashes)"]);
  assert.deepEqual(familyLineRefusals(targets, { ...PANELS, P8: { ...PANELS.P8!, sources: [] } }, MANIFEST, env.familiesFile), ["P8 lists no raw file, so its versions cannot be checked against family A's line"]);
  // A later F line that does not cover entry 2.
  const lastF = parseFamilyLines(readFileSync(env.familiesFile, "utf8"))
    .filter((l) => l.family === "F")
    .pop()!;
  const { prev: _prev, ...line } = lastF;
  appendFamilyLine(env.familiesFile, { ...line, trials: [] });
  assert.deepEqual(familyLineRefusals(targets, PANELS, MANIFEST, env.familiesFile), [`family F's latest line (research/v2/grid-t.json) does not cover entry 2 ${A33_ENTRIES[1].specHash.slice(0, 12)} F P13 carry relative h3`]);
});

test("refusals: uncommitted or changed rules, ledger, family lines, pins or code; no HEAD; no section 13; an unignored cache; raw files not in the committed manifest or with stale terms", async () => {
  const env = await fresh();
  const calls: string[][] = [];
  const ok = preflightRefusals({ ...env, git: fakeGit({ calls }) });
  assert.deepEqual(ok.refusals, []);
  assert.equal(ok.cs.ok, true);
  // The rule files commitState checks: RULE_FILES, the A24 pins (P13), the ledger and the family lines; the code: CODE_PATHS.
  const lsFiles = calls.find((c) => c[0] === "ls-files")!;
  assert.deepEqual(lsFiles.slice(2), [...RULE_FILES, "research/v2/a24-pins.json", "research/v2/trials.jsonl", "research/v2/families.jsonl"]);
  const statusCalls = calls.filter((c) => c[0] === "status").map((c) => c.slice(c.indexOf("--") + 1));
  assert.deepEqual(statusCalls[1], CODE_PATHS);
  const refused = (s: GitState) => preflightRefusals({ ...env, git: fakeGit(s) }).refusals.join("\n");
  assert.match(refused({ dirty: ["scripts/v2/a33-diagnostics.ts"] }), /code differs from HEAD: {2}M scripts\/v2\/a33-diagnostics\.ts/);
  assert.match(refused({ dirty: ["lib/v2/lab/diagnostics.ts"] }), /code differs from HEAD/);
  assert.match(refused({ dirty: ["research/v2/trials.jsonl"] }), /differs from HEAD: {2}M research\/v2\/trials\.jsonl/);
  assert.match(refused({ dirty: ["research/v2/families.jsonl"] }), /differs from HEAD: {2}M research\/v2\/families\.jsonl/);
  assert.match(refused({ dirty: ["research/v2/PROTOCOL.md"] }), /differs from HEAD: {2}M research\/v2\/PROTOCOL\.md/);
  for (const f of [...RULE_FILES, "research/v2/a24-pins.json", "research/v2/trials.jsonl"]) assert.match(refused({ untracked: [f] }), new RegExp(`not committed: ${f.replace(/[./]/g, "\\$&")}`));
  assert.match(refused({ head: null }), /no git HEAD/);
  assert.match(refused({ ignored: false }), /cache-v2\/a33 is not git-ignored/);
  writeFileSync(path.join(env.dir, "PROTOCOL.md"), "# Signals v2 protocol\n\n## 12. Something else\n");
  assert.match(refused({}), /research\/v2\/PROTOCOL\.md has no "## 13\. Amendment before Stage 2"/);

  // The manifest: every raw file version used must be a committed entry, with the code's terms (A11).
  const used: SourceHash = { key: "worldbank/CMO-Historical-Data-Monthly.xlsx", sha256: "a".repeat(64), bytes: 10, retrievedAt: "2026-12-01T00:00:00.000Z", url: "https://example.org/cmo.xlsx", licence: "CC BY 4.0" };
  const manifest = JSON.stringify({ entries: [{ source: "worldbank", name: "CMO-Historical-Data-Monthly.xlsx", sha256: used.sha256, retrievedAt: used.retrievedAt, url: used.url, licence: used.licence }] });
  assert.deepEqual(manifestRefusals([used], [], fakeGit({ committed: { "research/v2/manifest.json": manifest } })), []);
  assert.match(manifestRefusals([used], [], fakeGit({ committed: { "research/v2/manifest.json": JSON.stringify({ entries: [] }) } })).join(), /1 raw file versions the panels read are not in the committed research\/v2\/manifest\.json \(worldbank\/CMO-Historical-Data-Monthly\.xlsx\)/);
  assert.match(manifestRefusals([used], ["worldbank/CMO-Historical-Data-Monthly.xlsx: recorded \"x\", the code states \"y\""], fakeGit({ committed: { "research/v2/manifest.json": manifest } })).join(), /1 raw files record licence terms that differ from the code's \(A11\)/);

  // A full run under any refusal writes nothing.
  for (const o of [{ git: fakeGit({ dirty: ["scripts/v2/explore.ts"] }) }, { git: fakeGit({ ignored: false }) }, { manifest: [used] }, { stale: ["worldbank/x: stale"] }]) {
    const e = await fresh();
    const before = listing(e.dir);
    assert.throws(() => runA33Diagnostics(e.opts(o)), /refusing to run the A33 \(e\) diagnostics/);
    assertNothingWritten(e, before);
  }
  const e = await fresh();
  writeFileSync(path.join(e.dir, "PROTOCOL.md"), "# no section 13\n");
  const before = listing(e.dir);
  assert.throws(() => runA33Diagnostics(e.opts()), /has no "## 13\. Amendment before Stage 2"/);
  assertNothingWritten(e, before);
});

test("the identity checks bite: a book rebuilt with other options, a forecast count or Brier score that S and C do not match, a net Sharpe the series does not give", async () => {
  const env = await fresh();
  const targets = a33Targets(readTrials(env.ledgerFile));
  const r = reproduce(PANELS, targets);
  const f = targets.find((t) => t.entry?.entry === 2)!;
  const st = r.states.get("P13")!;
  const ev = r.evals.get(f.trial.specHash)!;
  const { fc, book } = rebuild(st, ev);
  assert.ok(book.weights && book.weights.length === st.panel.members.length);
  // The scale lag is the panel's publication gap (A27); rebuilt without it, the book is another one.
  assert.throws(() => rebuild({ ...st, panel: { ...st.panel, publicationGap: 0 } }, ev), /the rebuilt book is not the one evaluateTrial scored \(.*netSharpe/);
  assert.throws(() => rebuild(st, { ...ev, forecast: { ...ev.forecast, brier: ev.forecast.brier + 1e-6 } }), /the rebuilt forecast is not the one evaluateTrial scored \(brier\)/);
  assert.doesNotThrow(() => entryForecastLines(st, ev, fc));
  assert.throws(() => entryForecastLines(st, { ...ev, forecast: { ...ev.forecast, n: ev.forecast.n - 1 } }, fc), /S and C cover \d+ forecasts, evaluateForecast scored/);
  assert.throws(() => entryForecastLines(st, { ...ev, forecast: { ...ev.forecast, brier: ev.forecast.brier + 1e-6 } }, fc), /climBrier − brier = .* but 2C − S =/);
  assert.doesNotThrow(() => largestMonthOf(st, ev, book));
  assert.throws(() => largestMonthOf(st, ev, { ...book, stats: { ...book.stats, netSharpe: book.stats.netSharpe + 1e-6 } }), /the net series gives net Sharpe/);
  // Σ Ŵ·x against g: recorded, with how it differs, when a month does not reproduce.
  const tampered = { ...book, gross: Float64Array.from(book.gross) };
  tampered.gross[book.stats.first] += 1e-6;
  const id = largestMonthOf(st, ev, tampered).record.grossFromWeights;
  assert.deepEqual([id.reproduces, id.differingMonths, id.firstDifferingMonth, id.atLargestMonth], [false, 1, st.panel.months[book.stats.first], true]);
  assert.match(id.note!, /^the sum differs from g\(t\) beyond sameNumber at 1 of \d+ return months, by at most 0\.0000010000\d+ \(first at \d{4}-\d{2}\)/);
  assert.equal(largestMonthOf(st, ev, book).record.grossFromWeights.note, null);
  // Off P8 there is no Pink Sheet series; on P8 every member has one.
  assert.equal(seriesOf("P13", "AU"), null);
  assert.equal(seriesOf("P8", "coal"), "coal, australian");
  assert.throws(() => seriesOf("P8", "unobtainium"), /not in P8_MEMBERS/);
});

test("static guard: the diagnostics read panels only through the explore-mode loader, never quarantine() or the frozen config, and never append to the ledger or the family lines", () => {
  const src = readFileSync(path.join(HERE, "a33-diagnostics.ts"), "utf8");
  const imports = src.split("\n").filter((l) => l.startsWith("import "));
  const panelImport = imports.find((l) => l.includes("lib/v2/panels/index.ts")) ?? "";
  assert.match(panelImport, /loadExplorePanels/);
  assert.doesNotMatch(panelImport, /buildPanels|explorePanel[,\s}]/);
  assert.equal(imports.filter((l) => l.includes("lib/v2/quarantine.ts")).length, 0);
  assert.doesNotMatch(src, /\bquarantine\(|frozenConfigHash|"confirm"/);
  // From commodities.ts only the P8_MEMBERS constant (its builders read the cache).
  const commodities = imports.filter((l) => l.includes("panels/commodities.ts"));
  assert.deepEqual(commodities, ['import { P8_MEMBERS } from "../../lib/v2/panels/commodities.ts";']);
  for (const l of imports) assert.doesNotMatch(l, /sources\/(french|fed|rates|worldbank|fred|aqr|osap|bis)\.ts|panels\/(french|curve|anomalies|emfx|aqrfactors|oecdbonds|a24-holdouts)\.ts/, l);
  assert.doesNotMatch(src, /appendTrial|appendFamilyLine|appendFileSync|runExploration/);
  // Written once: files are published by hard link (writeOnce), never by a rename, which would replace one.
  assert.doesNotMatch(src, /renameSync/);
  // The record's name and the cache's place.
  assert.match(src, /A33_FILE = path\.join\(ROOT, "research", "v2", "a33-diagnostics\.json"\)/);
  assert.match(src, /A33_CACHE = path\.join\(V2_CACHE, "a33"\)/);
});
